/* node --import ./shared/themes/extless.mjs --test 'mobile/src/controls/*.check.ts'
   The controls over the mock desktops, with the real client and chat engine between. Needs
   shared/sessions and shared/themes beside it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { EVENT_CHATS, withEvents } from "../../../contract/eventRows/mock.ts";
import { createDemoWorld, createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { createMystical, FILE_MAX_BYTES, type Chat } from "../../../shared/node/index.ts";
import { MAY_ARRIVE_MS } from "../../../shared/profiles/index.ts";
import { createSessions } from "../../../shared/sessions/index.ts";
import { shownRun } from "./mode.ts";
import { needsWord, riskOf, type Pick, type Risk } from "./options.ts";
import { createPhoneControls } from "./phone.ts";
import { ownEnded, waitingIn, type QueueGuard, type QueueTarget } from "./queue.ts";
import { marked, readMessage } from "./search.ts";
import { noPaths, sayControl, takes } from "./words.ts";
import type { PickedFile } from "./tray.ts";

const png = (name = "plan.png", more: Partial<PickedFile> = {}): PickedFile => ({ name, mime: "image/png", size: 6, read: async () => "iVBORw0K", ...more });
const WAS = { model: null, mode: "auto", effort: null, profile: null };
const NONE: Risk = { turn: null, live: false, cards: [], approvals: 0 };
const S = IDS.studio, C = IDS.shortChat;

async function setup(o: Parameters<typeof createDemoWorld>[0] = {}, queueTarget: QueueGuard = () => ({ state: "exact" })) {
  const clock = manualClock(), world = createDemoWorld({ clock, latencyMs: 0, ...o });
  const app = createMystical(world), controls = createPhoneControls({ app, queueTarget, now: clock.now, lists: (n) => [...world.desktop(n)["chats"].values()].map((c) => ({ device: null, team: null, ...c.chat })) });
  const d = controls.app.desktop(S);
  await d.connect();
  const row = async (id: string): Promise<Chat> => { const got = await d.chats(); assert.ok(got.ok); return got.value.sessions.find((c) => c.id === id)!; };
  const posts = (path = "") => world.traffic.filter((r) => r.method === "POST" && r.path.includes(path));
  const send = (prompt: string, key = "draft-0001") => d.send({ chatId: C, project: "/notes", prompt, key });
  return { clock, world, app, raw: app.desktop(S), desk: world.desktop(S), controls, d, row, posts, send, tray: () => controls.trays.of(S, C).get() };
}
/** `settings` asks the same route without a pick. */
const changes = (posts: (path?: string) => { body?: unknown }[]) => posts("session/settings").filter((r) => "pick" in (r.body as object)).length;
const texts = (q: { get(): { list: Parameters<typeof waitingIn>[0] } }) => waitingIn(q.get().list).map((i) => i.text);

test("queue: edit, order, remove and send now, with one write for each tap", async () => {
  const { controls, desk, row, send, posts } = await setup();
  await send("long");
  const chat = await row(C), q = controls.queue(S, chat);
  for (const text of ["One", "Two", "Three"]) assert.equal((await controls.put({ nodeId: S, chat, text })).state, "queued");
  const at = (text: string) => waitingIn(q.get().list).find((i) => i.text === text)!;
  await q.move(at("Three"), "up");
  await q.move(at("One"), "down");
  assert.deepEqual(texts(q), ["Three", "One", "Two"]);
  const seen = at("One");
  assert.equal((await q.edit(seen, "One, better")).state, "saved");
  const clash = await q.edit(seen, "Mine");
  assert.ok(clash.state === "changed" && clash.now.text === "One, better", "someone else's words aren't written over");
  await q.remove(at("Two"));
  await q.sendNow(at("Three"));
  assert.match(q.get().note!.text, /Added to the running turn/);
  assert.deepEqual(texts(q), ["One, better"]);
  assert.equal(posts("queue/").length, 9);
  desk.pauseQueue(C, true);
  desk.deaf = true;
  await q.sendNow(at("One, better"));
  assert.match(q.get().note!.text, /paused/);
  assert.equal(q.get().list!.paused, true);
});

test("queue: a lost reply is looked up, never sent again, and never called queued", async () => {
  const { controls, world, row, send, posts } = await setup();
  await send("long");
  const chat = await row(C), q = controls.queue(S, chat);
  world.lose("reply");
  const got = await controls.put({ nodeId: S, chat, text: "Later" });
  assert.ok(got.state === "unsure" && /has a new prompt with these words/.test(got.message!));
  world.lose("request");
  const none = await controls.put({ nodeId: S, chat, text: "Lost" });
  assert.ok(none.state === "unsure" && /doesn't show it/.test(none.message!));
  assert.equal(posts("queue/enqueue").length, 2);
  world.lose("reply");
  await q.remove(waitingIn(q.get().list)[0]!);
  assert.match(q.get().note!.text, /No answer came back. It's no longer in the queue/);
  assert.equal(posts("queue/remove").length, 1);
});

test("queue: nothing leaves for a third machine's chat, or below admin", async () => {
  const { controls, desk, d, row, posts } = await setup();
  const mirror = await row(IDS.mirrorChat), own = await row(C);
  for (const chat of [mirror, { ...own, id: IDS.longChat, node: "9".repeat(32) }]) {
    assert.equal((await controls.put({ nodeId: S, chat, text: "hello" })).state, "refused");
    await controls.queue(S, chat).read();
    assert.match(controls.queue(S, chat).get().problem!, /another machine/);
  }
  desk.setLevel("work");
  await d.connect();
  const got = await controls.put({ nodeId: S, chat: own, text: "hello" });
  assert.ok(got.state === "refused" && /access/.test(got.message));
  assert.equal(posts().length, 0);
});

test("files: checked when picked, sent once with a message, then gone", async () => {
  const { controls, clock, d, send, tray, posts } = await setup();
  let read = 0;
  await controls.trays.add(S, C, [png("/data/user/0/cache/plan.png"), png("big.mov", { size: FILE_MAX_BYTES + 1, read: async () => { read++; return ""; } }), png("bad.png", { read: async () => { throw new Error("/private/x"); } })]);
  assert.deepEqual(tray().files.map((f) => f.name), ["plan.png"]);
  assert.equal(read, 0, "a file known to be too large isn't read");
  assert.equal(tray().note, "big.mov is over 10 MB. bad.png couldn't be read.");
  assert.ok((await send("Look")).ok);
  assert.equal((posts("run")[0]!.body as { images: string[] }).images.length, 1);
  assert.equal(tray().files.length, 0);
  // into the running turn
  const page = await d.chat(C, { tail: 1 });
  assert.ok(page.ok);
  await controls.trays.add(S, C, [png()]);
  assert.ok((await d.steer(page.value.turns.at(-1)!.id, "And this")).ok);
  assert.equal((posts("/steer")[0]!.body as { images: string[] }).images.length, 1);
  clock.step(60_000);
  await send("No files now", "draft-0002");
  assert.equal("images" in (posts("run").at(-1)!.body as object), false);
});

test("files: after a lost reply they never ride along with another message", async () => {
  const { controls, world, clock, d, send, tray, posts } = await setup();
  await d.chat(C, { tail: 1 });
  await controls.trays.add(S, C, [png()]);
  world.lose("request");
  assert.ok(!(await send("Look")).ok);
  assert.equal(tray().doubt, "Look");
  const before = posts().length, other = await send("Something else", "draft-0002");
  assert.ok(!other.ok && other.problem.kind === "invalid");
  assert.equal(posts().length, before);
  world.lose("reply"); // the same words again, by the person's tap: this one arrives
  assert.ok(!(await send("Look")).ok);
  await d.chat(C, { tail: 1 });
  assert.deepEqual([tray().files.length, tray().doubt], [0, null], "found in the chat with its file");
  clock.step(60_000);
  await controls.trays.add(S, C, [png()]);
  await controls.app.forget(S);
  assert.equal(tray().files.length, 0, "unpairing drops them");
});

test("files reach the desktop through the chat engine itself", async (t) => {
  const { controls, posts, clock: at } = await setup();
  // The mock's time stands still, so the turn stays live; the engine's waits give the test its turn.
  const clock = { now: at.now, sleep: () => new Promise<void>((ok) => { setTimeout(ok, 5); }) };
  const kept = new Map<string, string>();
  const storage = { getItem: async (k: string) => kept.get(k) ?? null, setItem: async (k: string, v: string) => { kept.set(k, v); }, removeItem: async (k: string) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] };
  const sessions = createSessions({ app: controls.app, storage: storage as never, clock });
  const s = await sessions.session(S, C);
  t.after(() => s.close()); // an open chat goes on asking, so a failed line below would keep this file from ending
  for (let i = 0; i < 200 && s.getSnapshot().link !== "online"; i++) await new Promise((ok) => setTimeout(ok, 5));
  await controls.trays.add(S, C, [png()]);
  s.setDraft("long look");
  for (let i = 0; i < 200 && s.getSnapshot().place?.state !== "known"; i++) await new Promise((ok) => setTimeout(ok, 5));
  const { place } = s.getSnapshot(); assert.ok(place?.state === "known");
  assert.equal(await s.send({ place: place.key }), true);
  assert.equal((posts("api/send")[0]!.body as { images: string[] }).images.length, 1);
  await controls.trays.add(S, C, [png("two.png")]);
  s.setDraft("Queue this");
  assert.equal(await s.queue(controls.put), true);
  assert.equal((posts("queue/enqueue")[0]!.body as { images: string[] }).images.length, 1);
  assert.equal(controls.trays.of(S, C).get().files.length, 0);
  await s.close();
});

test("queue: nothing that can run a prompt leaves unless its folder is sure; reading and editing go on", async () => {
  let is: QueueTarget | "throws" = { state: "exact" };
  const { controls, clock, desk, row, send, posts } = await setup({}, () => { if (is === "throws") throw new Error("/home/you/x"); return is; });
  const other = (await controls.app.desktop(S).createChat({ project: "/notes" }));
  assert.ok(other.ok);
  await controls.put({ nodeId: S, chat: await row(C), text: "Over" });
  clock.step(60_000);
  await send("long");
  const chat = await row(C), q = controls.queue(S, chat);
  await controls.put({ nodeId: S, chat, text: "One" });
  const item = () => waitingIn(q.get().list)[0]!, over = q.get().list!.items.find((i) => i.status === "done")!;
  desk.pauseQueue(C, true);
  await q.read();
  await controls.trays.add(S, C, [png()]);
  const before = posts().length;
  for (is of [{ state: "worktree" }, { state: "unknown", why: "/home/you/x is gone" }, "throws"] as (QueueTarget | "throws")[]) {
    await q.sendNow(item()); await q.resume(); await q.again(over, { withoutFiles: true }); await q.toChat(item(), other.value);
    assert.match(q.get().note!.text, /Nothing was sent.*could run in another one/);
    assert.doesNotMatch(q.get().note!.text, /home/);
    const put = await controls.put({ nodeId: S, chat, text: "Two" });
    assert.ok(put.state === "refused" && /stays here/.test(put.message));
  }
  assert.equal(posts().length, before, "no write left, here or to another folder");
  assert.equal(controls.trays.of(S, C).get().files.length, 1, "the files stay with the draft");
  await q.read();
  assert.ok(q.get().held && q.get().list!.items.length > 0, "still shown");
  assert.equal((await q.edit(item(), "One, better")).state, "saved");
  is = { state: "exact" };
  await q.resume();
  assert.equal(q.get().list!.paused, false);
});

test("queue: first, stop, run again without its file, and into another chat", async () => {
  const { controls, clock, d, row, posts } = await setup();
  const chat = await row(C), q = controls.queue(S, chat);
  await controls.trays.add(S, C, [png()]);
  await controls.put({ nodeId: S, chat, text: "long" });
  for (const text of ["One", "Two", "Three"]) await controls.put({ nodeId: S, chat, text });
  const at = (text: string) => q.get().list!.items.find((i) => i.text === text)!;
  await q.first(at("Three"));
  assert.deepEqual(texts(q), ["Three", "One", "Two"]);
  const made = await d.createChat({ project: "/notes" });
  assert.ok(made.ok);
  const to = (await controls.others(S, chat))!.find((c) => c.id === made.value.id)!;
  await q.toChat(at("Two"), { ...to, permission_mode: "plan" });
  assert.match(q.get().note!.text, /changed while you looked/);
  assert.equal(posts("queue/move").length, 0);
  await q.toChat(at("Two"), to);
  assert.deepEqual(texts(q), ["Three", "One"]);
  await q.stop(at("long"));
  assert.match(q.get().note!.text, /What waits can start/);
  clock.step(400);
  await q.read();
  assert.equal(at("Three").status, "running", "a stop lets the next one start");
  await q.again(at("long"), { withoutFiles: false });
  assert.equal(posts("queue/retry").length, 0, "not without a word about its file");
  await q.again(at("long"), { withoutFiles: true });
  assert.equal(at("long").status, "queued");
});

test("queue: a refused Run again is one write, isn't tried again, and is never called done", async () => {
  // A bare 404: this phone may not do that any more. A 409 has its reason, from a desktop that may still be asked.
  for (const [status, body] of [[404, { error: "not found" }], [404, {}], [409, { error: "This chat is in a turn.", why: "busy" }], [409, { error: "Something else changed there." }]] as const) {
    const { controls, clock, desk, row, posts } = await setup();
    const chat = await row(C), q = controls.queue(S, chat), name = `${status} ${JSON.stringify(body)}`;
    await controls.put({ nodeId: S, chat, text: "long" }); await q.read();
    const at = () => q.get().list?.items.find((i) => i.text === "long");
    await q.stop(at()!); clock.step(400); await q.read();
    const was = at()!; assert.ok(takes(was, "retry"), `${name}: the button is there`);
    const real = desk.handle.bind(desk);
    desk.handle = (from, method, path, sent) => (method === "POST" && path.endsWith("/queue/retry") ? { status, body } : real(from, method, path, sent));
    await q.again(was, { withoutFiles: true });
    const said = q.get().note?.text ?? "";
    for (let i = 0; i < 5; i++) { clock.step(5_000); await q.read(); }
    assert.equal(posts("queue/retry").length, 1, name); assert.ok(said && !/again\b.*(started|queue)|in the queue again|running now/i.test(said), `${name}: ${said}`);
    assert.equal(q.get().busy, null); assert.ok(!["queued", "running"].includes(at()?.status ?? "over"), name);
  }
});

test("queue: Mystical's own rows are only read, whatever the desktop says they take", async () => {
  const { controls, send, row, posts } = await setup();
  await send("long");
  const chat = await row(C), q = controls.queue(S, chat);
  await controls.put({ nodeId: S, chat, text: "Mine" });
  const own = { ...waitingIn(q.get().list)[0]!, automatic: true }, n = posts().length;
  assert.ok(own.can!.length && own.can!.every((op) => !takes(own, op)));
  await q.edit(own, "x"); await q.remove(own); await q.sendNow(own); await q.first(own); await q.stop(own); await q.again(own, { withoutFiles: true }); await q.toChat(own, chat);
  assert.equal(posts().length, n);
});

test("files go with a denial or an answer only when they were meant for that card, never with an allow", async () => {
  for (const [prompt, meant, choice, files] of [["approve", true, "deny", 1], ["approve", false, "deny", 0], ["approve", true, "allow", 0], ["question", true, "answer", 1]] as const) {
    const { controls, clock, d, send, tray, posts } = await setup();
    const sent = await send(prompt);
    assert.ok(sent.ok && sent.value.state === "started");
    clock.step(5000);
    const run = await d.run(sent.value.jobId);
    assert.ok(run.ok);
    const card = run.value.pending[0]!, ref = { chatId: C, jobId: sent.value.jobId, card };
    await controls.trays.add(S, C, [png()]);
    if (meant) controls.trays.answerWith(S, C, card.request_id);
    if (choice === "answer") await d.answerQuestion(ref, card.questions!.map((q) => ({ header: q.header, labels: [q.options[0]!.label] })));
    else await d.answerPermission(ref, choice);
    const body = posts("/respond")[0]!.body as { images?: string[] };
    assert.equal(body.images?.length ?? 0, files, `${prompt} ${choice}`);
    assert.equal(tray().files.length, 1 - files);
  }
});

test("Bypass: only with its warning, and only while what the warning said still holds", async () => {
  const { controls, d, clock, row, send, posts } = await setup();
  const chat = await row(C);
  const sent = await send("approve");
  assert.ok(sent.ok && sent.value.state === "started");
  const turn = sent.value.jobId;
  const go = (shown?: Risk) => controls.pick(S, chat, { still: () => true, desktop: "Studio", was: WAS, pick: { permissionMode: "bypassPermissions", confirmed: true }, ...(shown ? { shown } : {}) });
  assert.equal((await go()).state, "refused", "a caller can't confirm for the person");
  const early: Risk = { turn, live: true, cards: [], approvals: 0 };
  clock.step(5000);
  assert.equal((await go(early)).state, "moved", "a card came up under the warning");
  assert.equal(changes(posts), 0);
  const run = await d.run(turn);
  assert.ok(run.ok && run.value.pending.length === 1);
  const shown = riskOf({ turn: { id: turn, state: "live" }, cards: run.value.pending.map((card) => ({ ref: { card } })) } as never);
  assert.equal(shown.approvals, 1);
  const got = await go(shown);
  assert.ok(got.state === "set" && got.kept?.mode === "bypassPermissions" && !got.ask);
  const waits = async () => { const r = await d.run(turn); return r.ok && r.value.pending.length; };
  assert.equal(await waits(), 1, "the agent hasn't taken it yet, so nothing says it was allowed");
  clock.step(400);
  assert.equal(await waits(), 0);
});

test("Bypass is never picked over a card that starts helpers, nor where nobody can say what runs", async () => {
  // Made by this phone: at `run` it may still change such a chat.
  const { controls, d, clock, desk, row, send, posts, app } = await setup(), chat = { ...await row(C), origin: `node:${(await app.device()).deviceId}` };
  const go = (shown: Risk) => controls.pick(S, chat, { still: () => true, desktop: "Studio", was: WAS, pick: { permissionMode: "bypassPermissions" }, shown });
  const sent = await send("spawn");
  assert.ok(sent.ok && sent.value.state === "started");
  const turn = sent.value.jobId;
  clock.step(5000);
  const run = await d.run(turn);
  assert.ok(run.ok && run.value.pending.length === 1);
  const card = run.value.pending[0]!, risk: Risk = { turn, live: true, cards: [card.request_id], approvals: 1 };
  const no = await go(risk);
  assert.ok(no.state === "refused" && /starts helpers/.test(no.message), JSON.stringify(no));
  for (const scope of [undefined, "chat"] as const) assert.ok(!(await d.answerPermission({ chatId: C, jobId: turn, card }, "allow", scope ? { scope } : {})).ok);
  assert.equal(changes(posts) + posts("/respond").length, 0);
  assert.ok((await d.answerPermission({ chatId: C, jobId: turn, card }, "deny")).ok, "a Deny goes");
  // Below `work` the chat can't be read, so a turn from somewhere else could run in it unseen.
  desk.setLevel("run");
  await d.connect();
  for (const shown of [{ turn: null, live: false, cards: [], approvals: 0 }, { turn, live: false, cards: [], approvals: 0 }]) {
    const got = await go(shown);
    assert.ok(got.state === "refused" && /doesn't show whether a turn runs/.test(got.message), JSON.stringify(got));
  }
  assert.equal(changes(posts), 0);
});

test("settings and profiles: warned where the mode isn't known, and read back whatever came of it", async () => {
  const { controls, d, world, row, send, posts } = await setup();
  const chat = await row(C), none: Risk = { turn: null, live: false, cards: [], approvals: 0 };
  const page = await d.chat(C, { tail: 1 });
  assert.ok(page.ok);
  const shown = { ...none, turn: page.value.turns.at(-1)?.id ?? null };
  const go = (pick: Pick, more: { shown?: Risk; was?: typeof WAS | { model: null; mode: string; effort: null; profile: string } } = {}) => controls.pick(S, chat, { still: () => true, desktop: "Studio", was: WAS, pick, ...more });
  world.lose("reply");
  const lost = await go({ model: "claude-haiku-5-5" });
  assert.ok(lost.state === "unsure" && lost.kept?.model === "claude-haiku-5-5");
  assert.equal((await go({ effort: "huge" })).state, "other");
  assert.equal(changes(posts), 2);

  const got = await d.controls.profiles();
  assert.ok(got.ok);
  const by = (mode: string) => got.value.profiles.find((p) => p.mode === mode)!;
  assert.deepEqual([needsWord({ profile: by("default") }), needsWord({ profile: by("") }), needsWord({ profile: null }), needsWord({ profile: by("bypassPermissions") }), needsWord({ permissionMode: "something-new" })], [false, true, true, true, true]);
  for (const profile of [by(""), by("bypassPermissions"), null]) assert.equal((await go({ profile })).state, "refused");
  assert.equal((await go({ profile: { ...by("bypassPermissions"), mode: "default" } })).state, "moved", "someone gave it another mode since");
  assert.equal(posts("session/profile").length, 0);
  const careful = await go({ profile: by("default") });
  assert.ok(careful.state === "set" && careful.kept?.mode === "default" && careful.kept.profile === by("default").id);
  const before = posts("session/profile").length, open = await go({ profile: by("") }, { shown });
  assert.ok(open.state === "refused" && /names no mode/.test(open.message), "the fallback is told by no answer, so no yes covers it");
  assert.equal(posts("session/profile").length, before);
  const own = { model: null, mode: "default", effort: null, profile: by("default").id } as const;
  const off = await go({ profile: null }, { shown, was: own });
  assert.ok(off.state === "set" && off.kept?.mode === "default" && off.kept.profile === null && !off.ask, "without a profile it keeps the mode it had");
  const wrote = posts("session/profile").length;
  assert.equal((await go({ profile: by("ask") }, { shown, was: { ...WAS, profile: null } })).state, "review", "another agent's");
  assert.equal(posts("session/profile").length, wrote);
  await send("long");
  assert.equal((await go({ profile: by("bypassPermissions") }, { shown })).state, "moved", "a turn began under the warning");
});

test("mode: a mode picked by hand outlives ordinary messages, on a profile that asks nothing", async () => {
  const { controls, d, clock, row, send, posts } = await setup();
  const chat = await row(C), got = await d.controls.profiles();
  assert.ok(got.ok);
  assert.ok((await d.controls.chooseProfile(chat, got.value.profiles.find((p) => p.mode === "bypassPermissions")!, { confirmed: true })).ok);
  assert.equal((await controls.pick(S, chat, { still: () => true, desktop: "Studio", was: WAS, pick: { permissionMode: "default" } })).state, "set");
  for (const key of ["draft-0001", "draft-0002"]) { assert.ok((await send("Hello", key)).ok); clock.step(60_000); }
  assert.deepEqual(posts("run").map((r) => (r.body as { pick_once?: boolean }).pick_once), [true, true]);
  const now = await d.controls.settings(C);
  assert.equal(now.ok && now.value.permissionMode, "default");
});

test("mode: after a refused send that named a profile, nothing leaves until the mode was read and agreed to", async () => {
  const { controls, d, desk, clock, posts } = await setup();
  const made = await d.createChat({ project: "/notes" }), got = await d.controls.profiles();
  assert.ok(made.ok && got.ok);
  const chat = made.value, id = chat.id, m = controls.modes.of(S, id), free = got.value.profiles.find((p) => p.mode === "bypassPermissions")!;
  const send = (prompt: string, key: string, more: object = {}) => d.send({ chatId: id, project: "/notes", prompt, key, ...more });
  await send("long", "draft-0001");
  assert.ok((await d.controls.choose(id, { permissionMode: "default" })).ok);
  desk.setLevel("run"); // nothing there says which agent runs it
  const early = await send("Now", "draft-0002", { profile: free, permissionMode: "default" });
  assert.ok(!early.ok && /isn't certain which agent/.test(early.problem.message) && !m.get().ask);
  desk.setLevel("admin");
  assert.ok(!(await send("Now", "draft-0002", { profile: free, permissionMode: "default" })).ok, "busy");
  assert.deepEqual([m.get().known?.mode, m.get().ask?.state], ["bypassPermissions", "read"], "the profile stayed, the mode that was picked didn't");
  await controls.trays.add(S, id, [png()]);
  const before = posts("run").length, queued = posts("queue/").length;
  clock.step(60_000);
  assert.ok(!(await send("And this", "draft-0003")).ok);
  assert.equal((await controls.put({ nodeId: S, chat, text: "Later" })).state, "refused");
  assert.deepEqual([posts("run").length, posts("queue/").length, controls.trays.of(S, id).get().files.length], [before, queued, 1], "nothing left, and the file stays");
  await controls.modes.accept(S, id, "default", m.get().ask?.who);
  assert.ok(m.get().ask, "a yes to another mode than the one shown is none");
  assert.ok((await d.controls.choose(id, { permissionMode: "acceptEdits" })).ok); // from somewhere else
  await controls.modes.accept(S, id, "bypassPermissions", m.get().ask?.who);
  assert.deepEqual([m.get().known?.mode, m.get().ask?.why], ["acceptEdits", "The mode changed again."]);
  await controls.modes.accept(S, id, "acceptEdits", m.get().ask?.who);
  assert.equal(controls.modes.blocked(S, id), null);
  clock.step(600_000);
  assert.ok((await send("And this", "draft-0003")).ok);
});

test("mode: a profile change that is lost or came out otherwise is asked about; a failed read leaves it unknown", async () => {
  const { controls, d, raw, world, clock, desk, row, send } = await setup();
  const chat = await row(C), m = controls.modes.of(S, C), page = await d.chat(C, { tail: 1 }), got = await d.controls.profiles();
  assert.ok(page.ok && got.ok);
  const shown = { ...NONE, turn: page.value.turns.at(-1)!.id }, free = got.value.profiles.find((p) => p.mode === "bypassPermissions")!, careful = got.value.profiles.find((p) => p.mode === "default")!;
  desk.fallbackMode = "bypassPermissions";
  // Its reads go through, its one write loses the answer.
  const choose = raw.controls.chooseProfile;
  raw.controls.chooseProfile = (...a) => { world.lose("reply"); return choose(...a); };
  const lost = await controls.pick(S, chat, { still: () => true, desktop: "Studio", was: WAS, pick: { profile: free }, shown });
  raw.controls.chooseProfile = choose;
  assert.ok(lost.state === "unsure" && lost.ask);
  assert.deepEqual([m.get().known?.mode, m.get().ask?.state, m.get().until], ["bypassPermissions", "unread", clock.now() + MAY_ARRIVE_MS]);
  assert.equal((await controls.pick(S, chat, { still: () => true, desktop: "Studio", was: WAS, pick: { profile: careful } })).state, "refused", "the lost one may still arrive");
  clock.step(MAY_ARRIVE_MS);
  controls.modes.sync(S, C);
  assert.ok(!(await send("Hello")).ok);
  const settings = d.controls.settings;
  d.controls.settings = async () => ({ ok: false, problem: { kind: "desktop", message: "no" } });
  await controls.modes.read(S, C);
  assert.deepEqual([m.get().known, m.get().ask?.state], [null, "unread"]);
  assert.equal(shownRun({ chat, mode: { id: "default", now: true, failed: false, editor: false, who: null, key: null } }, m.get(), chat).mode, null, "not the old one");
  const calm = { ...m.get(), ask: null, known: { of: chat, model: null, mode: "auto", effort: null, profile: null } };
  assert.equal(shownRun({ chat, mode: { id: null, now: true, failed: false, editor: true, who: null, key: null } }, calm, chat).mode, null, "an editor's chat isn't in the mode its settings name");
  assert.ok(!(await send("Hello")).ok);
  d.controls.settings = settings;
  const safe = await controls.pick(S, chat, { still: () => true, desktop: "Studio", was: WAS, pick: { profile: careful } });
  assert.ok(safe.state === "set" && !safe.ask && m.get().ask?.state === "read", "who runs it is still to be agreed to");
  await controls.modes.accept(S, C, "default", m.get().ask?.who);
  assert.equal(m.get().ask, null);
  // Loosened between the last look and the change.
  raw.controls.chooseProfile = (...a) => { desk.spec.profiles = desk.spec.profiles!.map((p) => (p.id === careful.id ? { ...p, mode: "bypassPermissions" } : p)); return choose(...a); };
  await d.controls.choose(C, { permissionMode: "plan" });
  const loose = await controls.pick(S, chat, { still: () => true, desktop: "Studio", was: WAS, pick: { profile: careful } });
  assert.ok(loose.state !== "moved" && loose.state !== "review" && loose.ask && controls.modes.blocked(S, C));
});

test("queue: pausing leaves the turn running, and only a person's own ended rows go, one by one", async () => {
  const { controls, world, clock, desk, row, posts } = await setup();
  const chat = await row(C), q = controls.queue(S, chat), all = () => q.get().list!.items;
  const ended = async (...texts: string[]) => { for (const text of texts) { await controls.put({ nodeId: S, chat, text }); clock.step(60_000); } };
  await ended("One", "Two", "Three");
  desk.queue.add(C, "An update", [], true);
  clock.step(60_000);
  await controls.put({ nodeId: S, chat, text: "long" });
  await controls.put({ nodeId: S, chat, text: "Next" });
  await q.pause();
  assert.deepEqual([q.get().list!.paused, all().map((i) => i.status)], [true, ["done", "done", "done", "done", "running", "queued"]]);
  assert.deepEqual(ownEnded(q.get().list).map((i) => i.text), ["One", "Two", "Three"]);
  assert.deepEqual(ownEnded({ ...q.get().list!, items: all().map(({ automatic, ...i }) => i as never) }), [], "one that doesn't say whose it is stays");
  await q.remove({ ...all()[0]!, automatic: undefined } as never);
  assert.equal(posts("queue/remove").length, 0, "nor does it go by itself");
  const ids = all().map((i) => i.id); // whatever is asked for, only those go
  world.lose("reply");
  await q.clearOwn(ids);
  assert.deepEqual([all().map((i) => i.text), posts("queue/remove").length], [["Two", "Three", "An update", "long", "Next"], 1], "a lost reply ends it");
  await q.clearOwn(ids);
  assert.deepEqual([all().map((i) => i.text), posts("queue/remove").length, posts("clear-done").length], [["An update", "long", "Next"], 3, 0]);
});

test("stop: goes whatever the folder, the mode or the queue say, once, and only where the desktop lets this phone", async () => {
  const { controls, d, desk, clock, row, send, posts } = await setup({}, () => ({ state: "worktree" }));
  const chat = await row(C), q = controls.queue(S, chat), sent = await send("long");
  assert.ok(sent.ok && sent.value.state === "started");
  desk.queue.add(C, "Queued there");
  await controls.modes.raise(S, C, "test", null);
  desk.lacks.add("queue");
  await q.read();
  assert.ok(q.get().problem && controls.modes.blocked(S, C));
  assert.ok((await d.stop(sent.value.jobId)).ok);
  assert.deepEqual([posts("/interrupt").length, posts("queue/").length], [1, 0], "and nothing was paused for it");
  desk.lacks.clear();
  clock.step(400);
  await q.read();
  const row1 = q.get().list!.items[0]!;
  assert.equal(row1.status, "running", "what waited started by itself");
  await q.stop({ ...row1, automatic: true });
  assert.match(q.get().note!.text, /Stop beside your message/);
  assert.equal(posts("queue/cancel").length, 0, "an automatic row isn't cancelled");
  await q.stop(row1);
  assert.equal(posts("queue/cancel").length, 1);
  desk.setLevel("run");
  assert.equal((await d.stop(sent.value.jobId)).ok, false, "not this phone's chat");
});

test("search: every desktop in scope once, the ones left out named, and a hit leads to its message", async () => {
  const { controls, d, world } = await setup();
  const ws = [{ id: "default", name: "Default" }];
  const data = { machines: [{ id: S, name: "Studio", state: "online" as const, workspaces: ws }, { id: IDS.laptop, name: "Laptop", state: "online" as const, workspaces: ws }], chats: [], projects: [] };
  const all = { machine: null, workspace: null }, t = controls.transcripts;
  await Promise.all([t.search("Moved group 4", all, data), t.search("Moved group 40.", all, data)]);
  const got = t.get()!;
  assert.deepEqual([got.query, got.loading, got.missed, got.hits.length], ["Moved group 40.", false, ["Laptop"], 1]);
  assert.equal(world.traffic.filter((r) => r.nodeId === IDS.laptop && r.path.includes("search")).length, 0, "a desktop that won't answer isn't asked");
  const h = got.hits[0]!, ref = { nodeId: h.machine, project: h.project, chatId: h.id, turnId: h.turn!, seq: h.seq! };
  const found = await readMessage(d, ref);
  assert.ok(found.ok && found.value.parts.at(-1)!.hit && /Moved group 40/.test(found.value.parts.at(-1)!.text));
  assert.ok(!(await readMessage(controls.app.desktop(IDS.laptop), ref)).ok, "never on another desktop");
  assert.deepEqual(marked("a Rule, rules", "rule").filter((p) => p.on).map((p) => p.text), ["Rule", "rule"]);
});

test("search and a found message: an old dev server's command is in neither, and another agent's words aren't yours", async () => {
  const clock = manualClock(), world = createMockWorld(withEvents(demoDesktops()), { clock, latencyMs: 0 }), { grant, code } = DEMO_PAIRING.studio;
  world.desktop(S).openCode(grant, code, true);
  world.pairNow(S, grant);
  const controls = createPhoneControls({ app: createMystical(world), queueTarget: () => ({ state: "exact" as const }), now: clock.now }), d = controls.app.desktop(S);
  await d.connect();
  for (const w of ["PRIVATE-RUN", "PRIVATE-BG", "SHOP_PASS"]) {
    const all = await d.controls.searchChats(w), one = await d.controls.searchChat({ id: EVENT_CHATS.every, project: "/shop", title: "" }, w);
    assert.deepEqual([all.ok && all.value.length, one.ok && one.value.length], [0, 0], w);
  }
  const page = await d.chat(EVENT_CHATS.every);
  assert.ok(page.ok);
  const last = page.value.events.at(-1)!, found = await readMessage(d, { nodeId: S, project: "/shop", chatId: EVENT_CHATS.every, turnId: last.turn_id, seq: last.seq });
  assert.ok(!/PRIVATE|SHOP_PASS/.test(JSON.stringify(found)));
  const from = page.value.events.find((e) => e.type === "steer")!, other = await readMessage(d, { nodeId: S, project: "/shop", chatId: EVENT_CHATS.every, turnId: from.turn_id, seq: from.seq });
  assert.ok(other.ok);
  assert.equal(other.value.parts.at(-1)!.who, "other");
});

test("words: no path of the desktop or the phone reaches the screen", () => {
  assert.equal(noPaths("can't open /home/you/work/a.png now"), "can't open a.png now");
  assert.equal(noPaths("read and/or write"), "read and/or write");
  assert.doesNotMatch(sayControl({ kind: "unreachable", message: "can't reach 192.168.1.20" }, "Studio"), /192/);
});

test("queue: nothing is asked for a desktop that has turned this phone away, nor by an old queue through a new pairing", async () => {
  let looks = 0; const { controls, d, desk, row, world } = await setup({}, () => { looks++; return { state: "exact" }; }), chat = await row(C), old = controls.queue(S, chat), grant = { level: desk.device!.level, network: desk.device!.network };
  desk.pauseQueue(C, true); desk.queueThere(C, "Waits"); await old.read(); const item = old.get().list!.items[0]!;
  desk.removeDevice(); assert.equal((await d.connect()).ok, false);
  const n = world.traffic.length, was = looks, next = controls.queue(S, chat); assert.notEqual(next, old);
  await next.read(); await old.read(); assert.deepEqual([world.traffic.length - n, looks - was, next.get().list, old.get().list, next.get().reading], [0, 0, null, null, false]);
  world.pairNow(S, grant as Parameters<typeof world.pairNow>[1]); controls.clear(S); assert.ok((await controls.app.desktop(S).connect()).ok);
  const m = world.traffic.length; await old.read(); await old.recheck(); await old.pause(); await old.remove(item); await old.sendNow(item); await old.stop(item); await old.toChat(item, chat); assert.equal((await old.put("Later", [])).state, "refused");
  assert.deepEqual([world.traffic.length - m, looks - was], [0, 0]);
  const now = controls.queue(S, chat); await now.read(); assert.deepEqual(texts(now), ["Waits"]);
});
