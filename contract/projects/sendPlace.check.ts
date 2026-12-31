/**
 * MYSTICAL_DESKTOP=<a checkout with bridge/only_if.py> MYSTICAL_DESKTOP_BEFORE=<one with run_target.py alone> node --import ./shared/themes/extless.mjs --test contract/projects/sendPlace.check.ts
 *
 * A typed message to a chat that is there already: it runs once where the phone said it would, or nowhere. The app's own
 * clients, put together as App.tsx does, against real_send.py: two invented desktops made of the desktop's own code, whose
 * agents only write down where they were started. Without MYSTICAL_DESKTOP that code is this checkout's own bridge, and P00 fails when it
 * has no half of this: skipped tests are how the app shipped without one (2026-12-29). MYSTICAL_DESKTOP_OLD=<cdd5ba9f>: a desktop from
 * before the routes. tests/test_phone_send.py runs a few of these with the desktop's own. `d.ran()` is what counts, never an answer alone.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { after, test, type TestContext } from "node:test";
import { createPhoneControls } from "../../mobile/src/controls/phone.ts";
import { queueTargetFrom } from "../../mobile/src/controls/queue.ts";
import { quietLink, ruleless } from "../../mobile/src/data/quiet.ts";
import { createFlows } from "../../mobile/src/shell/flowHub.ts";
import { checkedLine, createBoards, DRAWINGS_HERE, feedbackGate, outcomeLine, sayBoardProblem } from "../../shared/designBoards/index.ts";
import type { Contact } from "../../shared/deviceRuns/index.ts";
import { actWords, lastLook, REVIEWS_NOW, toldOf } from "../../shared/flows/index.ts";
import { createMystical, withholdReceived, type NodeLink } from "../../shared/node/index.ts";
import { pinWorktrees } from "../../shared/projects/index.ts";
import { createSessions, NOT_STARTED, sayPlace, type ChatSession, type KeyValue } from "../../shared/sessions/index.ts";

type Said = Record<string, any>;
/** What the invented desktops would have started besides, and didn't. */
const HELD = new Set<string>();
after(() => { console.log(`# held back: ${[...HELD].sort().join(", ") || "nothing"}`); });
const HUB = "a1".repeat(16), FAR = "b2".repeat(16), PHONE = "f0".repeat(16), HERE = fileURLToPath(new URL("../..", import.meta.url));
const NEW = process.env["MYSTICAL_DESKTOP"] ?? HERE, able = existsSync(`${NEW}/bridge/run_target.py`), OLDEST = process.env["MYSTICAL_DESKTOP_OLD"] ?? "", OLD = existsSync(`${OLDEST}/bridge/dashboard/server.py`) && !existsSync(`${OLDEST}/bridge/run_target.py`) ? OLDEST : null;
/** One that holds a message to its place and to nothing else that was reviewed. */
const BEFORE = process.env["MYSTICAL_DESKTOP_BEFORE"] ?? "", before = { skip: existsSync(`${BEFORE}/bridge/run_target.py`) && !existsSync(`${BEFORE}/bridge/only_if.py`) ? false : "MYSTICAL_DESKTOP_BEFORE names no desktop from before only_if" };
const reviewed = { skip: existsSync(`${NEW}/bridge/only_if.py`) ? false : "MYSTICAL_DESKTOP names no desktop with only_if" };
const held = { skip: able ? false : "MYSTICAL_DESKTOP names no desktop with run_target" };
const nap = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
async function until(what: string, f: () => unknown, ms = 12000): Promise<void> {
  for (const end = Date.now() + ms; !f(); await nap(20)) if (Date.now() > end) assert.fail(`never came: ${what}`);
}

async function desk(t: TestContext, root = NEW) {
  const p = spawn("python3", ["-B", `${HERE}/contract/projects/real_send.py`, root], { stdio: ["pipe", "pipe", process.env["SEND_LOUD"] ? "inherit" : "ignore"] });
  const wait = new Map<number, (m: Said) => void>();
  let end: Said | null = null;
  createInterface({ input: p.stdout }).on("line", (l) => { const m = JSON.parse(l) as Said; if (m["end"]) end = m["end"]; else wait.get(m["n"])?.(m); });
  let n = 0;
  const tell = (what: string, x: Said = {}): Promise<any> => new Promise((ok, no) => {
    if (p.stdin.writableEnded) return; // a chat still looks around when its test is over
    const k = ++n;
    wait.set(k, (m) => (m["error"] ? no(new Error(`${what}: ${m["error"]}`)) : ok(m["ok"])));
    p.stdin.write(`${JSON.stringify({ n: k, do: what, ...x })}\n`);
  });
  const asks: string[] = [], sent: { path: string; body: any }[] = [], net: { lose: string; /** Right before a prompt gets there. */ before?: (() => Promise<unknown>) | undefined; /** Which path that is, when it isn't a prompt's own. */ at?: string; edit?: (path: string, got: { status: number; body: any }) => void } = { lose: "" };
  const wire = { async request(r: { method: string; path: string; body?: unknown }) {
    if (r.method === "POST" && !/session\/(settings|choices)$|\/chat\/design/.test(r.path)) sent.push({ path: r.path.replace("/node/api/", ""), body: r.body });
    asks.push(r.path);
    if (net.before && r.method === "POST" && (net.at ? r.path.endsWith(net.at) : /\/(run|send)$/.test(r.path))) { const go = net.before; net.before = undefined; await go(); }
    const got = await tell("request", { method: r.method, path: r.path, body: r.body });
    if (net.lose && r.method === "POST" && r.path.endsWith(net.lose)) { net.lose = ""; throw Object.assign(new Error("no_reply"), { code: "no_reply" }); }
    net.edit?.(r.path, got);
    return got;
  } } as unknown as NodeLink;
  const kept = new Map<string, string>(), storage: KeyValue = { getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => { kept.set(k, v); }, removeItem: async (k) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] };
  const pairing = { self: async () => ({ deviceId: PHONE, name: "Phone" }), list: async () => [{ id: HUB, name: "Hub", endpoint: { transport: "lan", host: "x", port: 1 } }] } as unknown as Parameters<typeof createMystical>[0]["pairing"];
  const gate = feedbackGate(quietLink(wire)), placed = withholdReceived(gate.link), pins = pinWorktrees(placed, storage), base = createMystical({ link: ruleless(pins.link), pairing });
  const controls = createPhoneControls({ app: base, queueTarget: queueTargetFrom(pins), lists: placed.rows });
  let key = 0;
  // Every wait is a tenth of the app's.
  const sessions = createSessions({ app: controls.app, storage, everyMs: 1000, newKey: () => `draft-${String(++key).padStart(6, "0")}`, clock: { now: Date.now, sleep: (ms) => nap(ms / 10) } });
  t.after(async () => {
    await sessions.suspend();
    const gone = new Promise<number | null>((ok) => { if (p.exitCode !== null) ok(p.exitCode); else p.once("close", ok); }), late = setTimeout(() => p.kill(), 60_000);
    p.stdin.end(); const code = await gone; clearTimeout(late);
    assert.ok(code === 0 && end, `the invented desktop didn't end cleanly, ${code}: ${JSON.stringify(end)}`);
    for (const k of Object.keys({ ...end["held"], ...end["refused"] })) HELD.add(k);
  });
  const open = async (chat: string) => { const s = await sessions.session(HUB, chat); await until("the chat", () => s.getSnapshot().link === "online"); return s; };
  const known = async (s: ChatSession) => { await until("where it runs", () => s.getSnapshot().place?.state === "known"); return s.getSnapshot().place as Extract<NonNullable<ReturnType<ChatSession["getSnapshot"]>["place"]>, { state: "known" }>; };
  /** Flows, offered reviews and design feedback, put together as App.tsx does. */
  const work = async () => {
    const got = await controls.app.desktop(HUB).connect(); assert.ok(got.ok);
    const contact: Contact = { desktop: got.value, problem: null, readAt: 1 }, link = ruleless(pins.link);
    const hub = createFlows({ link, over: (l) => createMystical({ link: l, pairing }).desktop(HUB), contact: () => contact, pins, begin: controls.begin, starting: controls.starting, blocked: controls.blocked, staged: () => 0 }); hub.saw(HUB);
    return { flows: hub.on(HUB), hub, boards: createBoards({ link, gate, desktop: (id) => controls.app.desktop(id), keep: storage as never, guard: { blocked: (n, c) => controls.blocked(n, c), tray: (n, c) => controls.trays.of(n, c).get() } }) };
  };
  /** The tap on Send, with what is on screen. */
  const tap = (s: ChatSession, o: { force?: boolean } = {}) => { const now = s.getSnapshot(); return s.send({ ...o, shown: now.mode.key, place: now.place?.state === "known" ? now.place.key : null }); };
  return { tell, asks, sent, net, sessions, controls, pins, open, known, tap, work, kept, change: (what: string, x: Said = {}) => tell("change", { what, ...x }), ran: () => tell("ran") as Promise<{ cwd: string; branch: string; mode: string; model: string; told: unknown }[]>, ways: () => sent.map((x) => x.path) };
}
const text = (s: ChatSession) => s.getSnapshot().draft.text, notice = (s: ChatSession) => s.getSnapshot().notice?.text ?? "", place = (s: ChatSession) => s.getSnapshot().place;
const refused = (s: ChatSession) => { const p = place(s); return p?.state === "refused" ? p.words : ""; };

test("P00 the desktop in this checkout has its half: the app sends to no other", () => {
  for (const half of ["run_target.py", "only_if.py"]) assert.ok(existsSync(`${HERE}/bridge/${half}`), `bridge/${half} is gone, so the app can't write in a chat that is there already`);
});

test("P01 it runs once in the place on screen: the checkout, a worktree, a folder inside either, one that came back, another machine", held, async (t) => {
  for (const [what, make, cwd, branch, there] of [
    ["the checkout", {}, "shop", "main", false], ["a worktree", { at: "tidy" }, ".worktrees/shop/tidy", "wt/tidy", false], ["inside it", { at: "till" }, "shop/packages/till", "main", false],
    ["inside a worktree", { at: "tidy till" }, ".worktrees/shop/tidy/packages/till", "wt/tidy", false], ["came back", { back: true }, "shop", "main", false],
    ["another machine", { away: true }, "far", "main", true], ["a Butler there", { away: true, butler: true }, "far", "main", true], ["a Butler's task there", { away: true, origin: "butler" }, "far", "main", true],
  ] as const) {
    const m = make as Said, d = await desk(t), chat = await d.tell("chat", m);
    if (m["away"] || m["back"]) await d.tell("away", { chat });
    if (m["back"]) await d.change("back", { chat });
    const before = await d.tell("row", { chat }), s = await d.open(chat), at = await d.known(s);
    assert.deepEqual([at.where.machine.here, at.where.machine.id, at.where.branch, at.where.butler, at.where.folder?.endsWith(`/work/${cwd}`)], [!there, there ? FAR : HUB, branch, !!m["butler"], true], what);
    s.setDraft("Go on");
    assert.equal(await d.tap(s), true, `${what}: ${notice(s)}`);
    const ran = await d.ran();
    assert.deepEqual(ran.map((r) => [r.cwd, r.branch]), [[cwd, branch]], what); assert.match(JSON.stringify(ran[0]!.told), /Go on"/, what);
    assert.deepEqual([d.ways(), text(s), await d.tell("waits", { chat })], [["send"], "", 0], what);
    assert.deepEqual(Object.keys(d.sent[0]!.body).sort(), ["pick_once", "prompt", "session_id", "target"], "no setting goes along that a late refusal would leave behind");
    assert.deepEqual(await d.tell("row", { chat }), before, `${what}: its own settings stay`);
    assert.deepEqual((await d.tell("went")).filter((p: string) => /\/(run|sessions)$/.test(p)), [], what);
  }
});

const REFUSED: [what: string, away: boolean, when: string | undefined][] = [];
for (const what of ["sent out", "moved", "branch", "worktree gone", "deleted", "phone paired again", "phone lowered", "phone at run"]) for (const when of [undefined, "waiting", "last"]) REFUSED.push([what, false, when]);
for (const what of ["back", "moved there", "branch there", "unpaired there", "paired there again", "far away", "far older", "deleted"]) for (const when of [undefined, "waiting", "leaving"]) REFUSED.push([what, true, when]);
test("P02 changed since it was shown, in between or at the last moment: nothing runs, once refused is not tried again, and the words stay", held, async (t) => {
  const wrong: string[] = [];
  for (const [what, away, when] of REFUSED) {
    const name = `${what}, ${away ? "there" : "here"}, ${when ?? "before"}`, d = await desk(t), chat = await d.tell("chat", { at: "tidy" }), there = away ? await d.tell("away", { chat }) : null, s = await d.open(chat);
    await d.known(s); s.setDraft("Go on");
    await d.change(what, { chat, there, when });
    const went = await d.tap(s), ran = await d.ran(), ways = d.ways();
    if (went || ran.length || ways.some((w) => w !== "send") || ways.length > 1 || (what !== "deleted" && text(s) !== "Go on") || (what !== "deleted" && !notice(s) && !s.getSnapshot().problem)) wrong.push(`${name}: ${JSON.stringify([went, ran, ways, text(s), notice(s)])}`);
    await nap(120);
    if (d.ways().length > 1) wrong.push(`${name}: sent again`);
  }
  assert.deepEqual(wrong, []);
});

test("P03 what isn't on screen doesn't go: no place yet, another one by now, or one from before the phone was away", held, async (t) => {
  const d = await desk(t), chat = await d.tell("chat"), s = await d.open(chat);
  await d.known(s); s.setDraft("Go on");
  for (const at of [undefined, null, "", "[]"]) { assert.equal(await s.send({ shown: s.getSnapshot().mode.key, place: at as never }), false); assert.match(notice(s), /^Not sent/); }
  const old = (await d.known(s)).key;
  await d.sessions.suspend(); assert.equal(place(s), null, "nothing is kept of it while away");
  await d.change("moved", { chat }); d.sessions.resume();
  await until("another place", () => { const p = place(s); return p?.state === "known" && p.key !== old; });
  assert.equal(await s.send({ shown: s.getSnapshot().mode.key, place: old }), false); assert.match(notice(s), /has changed/);
  assert.deepEqual([d.ways(), await d.ran(), text(s)], [[], [], "Go on"]);
  // The folder check from before stays: a moved chat needs its yes on the Project tab, whatever the line says.
  assert.equal(await d.tap(s), false); assert.match(notice(s), /Agree to its new folder in the chat's Project tab/); assert.deepEqual([d.ways(), text(s)], [[], "Go on"]);
  const at = await d.pins.mayRun(HUB, chat); assert.ok(!at.ok && at.now); assert.ok((await d.pins.accept(HUB, chat, at.now)).ok);
  await d.known(s); assert.equal(await d.tap(s), true, notice(s)); assert.deepEqual((await d.ran()).map((r) => r.cwd), ["other"], "looked at again and agreed to, it goes to the new one");
});

test("P04 a desktop from before the routes: said before anything is typed, and nothing leaves. A new chat's first message, Add and Stop go on", { skip: OLD ? false : "MYSTICAL_DESKTOP_OLD names no desktop from before run_target" }, async (t) => {
  for (const make of [{}, { at: "tidy" }, { at: "till" }] as Said[]) {
    const d = await desk(t, OLD!), chat = await d.tell("chat", make), s = await d.open(chat);
    await until("why not", () => refused(s)); assert.match(refused(s), /^Update Mystical on Hub to write in this chat from here\./);
    s.setDraft("Go on"); assert.equal(await d.tap(s), false); assert.match(notice(s), /^Not sent\. Update Mystical on Hub/);
    assert.deepEqual([d.ways(), await d.ran(), text(s)], [[], [], "Go on"]);
  }
  const d = await desk(t, OLD!), got = await d.sessions.start({ nodeId: HUB, project: "/shop", text: "Something new", confirm: async (s) => s.send({ shown: s.getSnapshot().mode.key }) });
  assert.ok(got.ok && got.sent, JSON.stringify(got)); assert.deepEqual([(await d.ran()).map((r) => [r.cwd, r.told]), d.ways()], [[["shop", "Something new"]], ["sessions", "run"]]);
  // That chat has a turn now, so its next message is held too.
  const s = await d.open((got as { chatId: string }).chatId); await until("why not, for the second message", () => refused(s)); s.setDraft("And more"); assert.equal(await d.tap(s), false); assert.equal(d.ways().length, 2);
});

test("P05 the machine behind it is the older one, or there was no first message there yet: said before, and nothing leaves", held, async (t) => {
  for (const [what, words] of [["far older", /^Update Mystical on the machine this chat runs on/], ["no first", /hasn't worked on its machine yet/], ["far away", /doesn't answer Hub/]] as const) {
    const d = await desk(t), chat = await d.tell("chat");
    await d.tell("away", { chat, first: what !== "no first" }); if (what !== "no first") await d.change(what);
    const s = await d.open(chat); await until("why not", () => refused(s)); assert.match(refused(s), words);
    s.setDraft("Go on"); assert.equal(await d.tap(s), false); assert.deepEqual([d.ways(), await d.ran(), text(s)], [[], [], "Go on"], what);
  }
});

test("P06 the feature on /node/info proves nothing by itself, either way", held, async (t) => {
  const d = await desk(t), chat = await d.tell("chat");
  d.net.edit = (path, got) => { if (path === "/node/info") delete got.body.features; };
  const s = await d.open(chat); await d.known(s); s.setDraft("Go on"); assert.equal(await d.tap(s), true, "the route answered for this chat"); assert.equal((await d.ran()).length, 1);
  const e = await desk(t), other = await e.tell("chat");
  e.net.edit = (path, got) => { if (path.startsWith("/node/api/send-target")) { got.status = 404; got.body = { error: "not found" }; } };
  const x = await e.open(other); await until("why not", () => refused(x)); x.setDraft("Go on"); assert.equal(await e.tap(x), false); assert.deepEqual([e.ways(), await e.ran()], [[], []]);
});

test("P07 busy: nothing is sent, put in line or taken as an answer. Add names the turn, the card has its own answer, and Stop stops", held, async (t) => {
  for (const at of ["shop", "till"]) {
    const d = await desk(t), chat = await d.tell("chat", { at }), s = await d.open(chat); await d.known(s);
    const shown = { shown: s.getSnapshot().mode.key, place: (place(s) as { key: string }).key }; s.setDraft("Go on");
    const job = await d.tell("works", { chat, asks: true });
    assert.equal(await s.send(shown), false); assert.deepEqual([(await d.tell("said_to", { chat })).pending, await d.tell("waits", { chat }), text(s)], [1, 0, "Go on"], "the question is still open");
    await until("its card", () => s.getSnapshot().cards.length === 1); const sends = d.ways().length;
    await s.answerQuestion(s.getSnapshot().cards[0]!.key, [{ header: "Size", labels: ["Large"] }]);
    await until("the answer there", () => !s.getSnapshot().cards.length); assert.deepEqual(d.ways().slice(sends), [`run/${job}/respond`]);
    await until("Add", () => s.getSnapshot().turn.state === "live" && !s.getSnapshot().busy);
    assert.equal(await s.add({ shown: s.getSnapshot().mode.key }), true, notice(s)); await s.stop();
    assert.deepEqual([d.ways().slice(sends + 1), await d.tell("waits", { chat }), await d.ran()], [[`run/${job}/steer`, `run/${job}/interrupt`], 0, []], at);
  }
});

test("P08 the answer is lost: said, never sent again by itself, and somebody's same words there don't clear yours", held, async (t) => {
  for (const [what, away] of [["the phone's own", false], ["between the desktops", true]] as const) {
    const d = await desk(t), chat = await d.tell("chat"); if (away) await d.tell("away", { chat });
    const s = await d.open(chat); await d.known(s); s.setDraft("Go on");
    if (away) await d.change("far loses"); else d.net.lose = "/send";
    assert.equal(await d.tap(s), false); assert.ok(notice(s), what);
    assert.equal((await d.ran()).length, 1); await nap(600);
    assert.deepEqual([d.ways(), (await d.ran()).length, text(s)], [["send"], 1, "Go on"], what);
  }
  // It never arrived, and a person at the desktop types the very same.
  const d = await desk(t), chat = await d.tell("chat"), s = await d.open(chat); await d.known(s); s.setDraft("Go on");
  d.net.edit = (path, got) => { if (path.endsWith("/send")) { got.status = 502; got.body = { error: "gone quiet" }; } };
  await d.change("phone paired again"); // so it is refused there, and the phone hears only noise
  assert.equal(await d.tap(s), false); delete d.net.edit; assert.deepEqual(await d.ran(), []);
  await d.tell("types", { chat, text: "Go on" }); assert.equal((await d.ran()).length, 1);
  await until("the other one's turn", () => s.getSnapshot().turn.state === "ended"); await nap(400);
  assert.equal(text(s), "Go on"); await until("the doubt", () => /can't be told whether it is yours/.test(notice(s)) || !!s.getSnapshot().draft.unsure); assert.deepEqual(d.ways(), ["send"]);
  await d.tell("types", { chat, text: "Something else" }); await d.ran(); await nap(400); assert.equal(text(s), "Go on", "nor does anything else said there");
});

test("P09 taken, and not begun yet: the words stay until that very turn has worked, also when it is refused after all", held, async (t) => {
  for (const [what, end] of [["slow", ""], ["slow, then branch", "Go on"]] as const) {
    const d = await desk(t), chat = await d.tell("chat", { at: "tidy" }), s = await d.open(chat); await d.known(s); s.setDraft("Go on");
    await d.change(what, { chat, when: "last" });
    assert.equal(await d.tap(s), false); assert.match(notice(s), /took your message, but doesn't say yet that the work began/); assert.equal(text(s), "Go on");
    const ran = await d.ran(); assert.equal(ran.length, end ? 0 : 1, what);
    if (end) { await nap(900); assert.equal(text(s), end); } else await until("the draft to go", () => text(s) === "");
    assert.deepEqual(d.ways(), ["send"], what);
  }
});

test("P10 the desktop asks for a new chat: that is not sent. Send it here is the person's, and is held to the same place", held, async (t) => {
  const d = await desk(t), chat = await d.tell("chat", { at: "tidy" }), s = await d.open(chat); await d.known(s); s.setDraft("Go on"); await d.change("suggests");
  assert.equal(await d.tap(s), false); assert.deepEqual([s.getSnapshot().held?.reason, text(s), s.getSnapshot().draft.unsure, await d.ran()], ["Another subject", "Go on", undefined, []]);
  assert.equal(await d.tap(s, { force: true }), true, notice(s)); assert.deepEqual([(await d.ran()).map((r) => r.cwd), d.ways(), d.sent.map((x) => !!x.body.target)], [[".worktrees/shop/tidy"], ["send", "send"], [true, true]]);
});

test("P11 this phone's access goes: place and target go with it, and the words come back only to who may write there", held, async (t) => {
  const d = await desk(t), chat = await d.tell("chat"), s = await d.open(chat); await d.known(s); s.setDraft("Go on"); await d.tell("change", { what: "phone removed" });
  assert.equal(await d.tap(s), false); await until("no place", () => place(s) === null); assert.deepEqual([d.ways().filter((w) => w !== "send"), await d.ran()], [[], []]);
  const f = await desk(t), copy = await f.tell("copy"), row = await f.sessions.session(HUB, copy); await nap(300); assert.notEqual(row.getSnapshot().place?.state, "known"); row.setDraft("Go on");
  assert.equal(await f.tap(row), false); assert.deepEqual([f.ways(), await f.ran()], [[], []], "a copy takes nothing");
});

test("P12 a reply typed to a question in an answer's prose is a message like any other: held to the place on screen", held, async (t) => {
  const d = await desk(t), chat = await d.tell("chat"), s = await d.open(chat) as ChatSession & { reply?(key: string, text: string, how: object): Promise<boolean> };
  assert.ok(s.reply, "it has to run here");
  const asked = () => (s.getSnapshot() as unknown as { asked: { key: string } | null }).asked;
  await d.known(s); s.setDraft("ASK me"); assert.equal(await d.tap(s), true); await d.ran(); await until("the question", asked);
  const { key } = asked()!, how = async () => ({ shown: s.getSnapshot().mode.key, place: (await d.known(s)).key }), first = await how();
  assert.equal(await s.reply(key, "Yes", { shown: first.shown }), false); assert.deepEqual([d.ways(), text(s)], [["send"], ""], "without a place it is refused, and leaves no words in the box");
  await d.change("sent out", { chat }); assert.equal(await s.reply(key, "Yes", first), false); await d.change("back", { chat });
  assert.equal((await d.ran()).length, 1, "nor to another place"); s.setDraft("");
  await until("the question, again", asked); assert.equal(await s.reply(asked()!.key, "Yes", await how()), true, notice(s));
  const { path, body } = d.sent.at(-1)!; assert.deepEqual([path, body.prompt, "request_id" in body, "behavior" in body, "answers" in body], ["send", "Yes", false, false, false]);
  await d.ran(); const n = d.ways().length;
  assert.equal(await s.reply(key, "Yes", await how()), false, "that question is answered"); assert.deepEqual([d.ways().length, text(s)], [n, ""]);
});

type Replies = ChatSession & { getSnapshot(): { asked: { key: string } | null } };
/** A chat whose last answer ends in a question, asked by a message from the phone. */
async function prose(d: Awaited<ReturnType<typeof desk>>, chat: string): Promise<{ s: Replies; key: string; how(): Promise<{ shown: string | null; place: string }> }> {
  const s = await d.open(chat) as Replies; await d.known(s); s.setDraft("ASK me"); assert.equal(await d.tap(s), true, notice(s)); await d.ran(); await until("the question", () => s.getSnapshot().asked);
  return { s, key: s.getSnapshot().asked!.key, how: async () => ({ shown: s.getSnapshot().mode.key, place: (await d.known(s)).key }) };
}

test("P12a a reply reaches its own chat once, also after two taps, and no other chat", held, async (t) => {
  const d = await desk(t), other = await d.tell("chat", { title: "Beside it" }), chat = await d.tell("chat"), { s, key, how } = await prose(d, chat), at = await how();
  assert.deepEqual(await Promise.all([s.reply(key, "Yes", at), s.reply(key, "Yes", at)]), [true, false]); await d.ran();
  assert.deepEqual([await d.tell("turns", { chat }), await d.tell("turns", { chat: other }), d.ways(), text(s)], [["ASK me", "Yes"], [], ["send", "send"], ""]);
  assert.equal(d.sent.at(-1)!.body.session_id, chat);
});

test("P12b another question by then, or words in the box: nothing is sent, and the box stays as it was", held, async (t) => {
  let d = await desk(t), chat = await d.tell("chat"), { s, key, how } = await prose(d, chat), at = await how();
  await d.tell("types", { chat, text: "ASK another" }); await d.ran();
  assert.equal(await s.reply(key, "Yes", at), false); assert.deepEqual([d.ways(), text(s), await d.tell("turns", { chat })], [["send"], "", ["ASK me", "ASK another"]]); assert.match(notice(s), /Nothing was sent|Not sent/);
  d = await desk(t); chat = await d.tell("chat"); ({ s, key, how } = await prose(d, chat)); at = await how(); s.setDraft("My own words");
  assert.equal(await s.reply(key, "Yes", at), false); assert.deepEqual([d.ways(), text(s), await d.tell("turns", { chat })], [["send"], "My own words", ["ASK me"]]);
});

test("P12c its machine's pairing changed, or it runs elsewhere by then: nothing is sent, and the box stays empty", held, async (t) => {
  let d = await desk(t), chat = await d.tell("chat"); await d.tell("away", { chat });
  let { s, key, how } = await prose(d, chat), at = await how(), asks = d.asks.filter((x) => x.includes("send-target")).length; const gone = d.sessions.forget(FAR);
  assert.equal(await s.reply(key, "Yes", at), false, "the pairing it was shown under"); await gone; assert.deepEqual([d.ways(), text(s)], [["send"], ""]);
  await d.known(s); assert.ok(d.asks.filter((x) => x.includes("send-target")).length > asks, "asked again");
  assert.equal(await s.reply(key, "Yes", await how()), true, notice(s)); assert.deepEqual(d.ways(), ["send", "send"]);
  // This phone's pairing with a machine that has nothing to do with the chat changes nothing.
  d = await desk(t); chat = await d.tell("chat"); ({ s, key, how } = await prose(d, chat)); at = await how(); void d.sessions.forget(FAR); assert.equal(place(s)?.state, "known");
  // Between the look at the question and the message itself.
  d.net.before = () => d.change("sent out", { chat }); assert.equal(await s.reply(key, "Yes", at), false); assert.equal((await d.ran()).length, 1, "it ran nowhere"); assert.equal(d.ways().filter((w) => w === "send").length, 2, "and isn't tried again");
});

test("P12d on a desktop from before the routes a question's card is still answered, by its own route, and a reply to prose isn't sent", { skip: OLD ? false : "MYSTICAL_DESKTOP_OLD names no desktop from before run_target" }, async (t) => {
  const d = await desk(t, OLD!), chat = await d.tell("chat"); await d.tell("types", { chat, text: "ASK me" }); await d.ran();
  const s = await d.open(chat) as Replies; await until("the question", () => s.getSnapshot().asked); await until("why not", () => refused(s));
  assert.equal(await s.reply(s.getSnapshot().asked!.key, "Yes", { shown: s.getSnapshot().mode.key, place: null }), false); assert.match(notice(s), /^Not sent\. Update Mystical on Hub/); assert.doesNotMatch(notice(s), /Your text is kept/); assert.deepEqual([d.ways(), text(s)], [[], ""]);
  const job = await d.tell("works", { chat, asks: true }); await until("its card", () => s.getSnapshot().cards.length === 1); assert.equal(s.getSnapshot().asked, null, "never both");
  await s.answerQuestion(s.getSnapshot().cards[0]!.key, [{ header: "Size", labels: ["Large"] }]); await until("the answer there", () => !s.getSnapshot().cards.length);
  assert.deepEqual([d.ways(), text(s)], [[`run/${job}/respond`], ""]);
});

test("P13 a phone at run: machine, project and branch, no folder and no guess at one, and it goes there. Its first message by run, the next ones held", held, async (t) => {
  const d = await desk(t); await d.change("phone at run");
  const got = await d.sessions.start({ nodeId: HUB, project: "/shop", text: "Tidy up", confirm: async (s) => s.send({ shown: s.getSnapshot().mode.key }) }); assert.ok(got.ok && got.sent, JSON.stringify(got)); await d.ran();
  const chat = got.chatId, s = await d.open(chat), words = () => { const p = place(s); return p ? sayPlace(p, "Hub") : ""; };
  const at = await d.known(s); assert.deepEqual([at.where.folder, at.where.project, at.where.branch], [null, "/shop", "main"]); assert.equal(words(), "Runs on Hub, in /shop on main. Its folder isn't shown to this phone.");
  s.setDraft("Go on"); assert.equal(await d.tap(s), true, notice(s)); assert.deepEqual([(await d.ran()).map((r) => r.cwd), d.ways()], [["shop", "shop"], ["sessions", "run", "send"]]);
  // Moved there meanwhile: what was shown is refused, and the new place is one to look at.
  const old = (await d.known(s)).key; s.setDraft("And then"); await d.change("moved to tidy", { chat }); assert.equal(await s.send({ shown: s.getSnapshot().mode.key, place: old }), false); assert.match(notice(s), /has changed/); assert.equal(text(s), "And then");
  await until("the branch", () => /on wt\/tidy/.test(words())); assert.equal(await d.tap(s), true, notice(s)); assert.equal((await d.ran()).at(-1)!.cwd, ".worktrees/shop/tidy");
  await d.known(s); s.setDraft("Then there"); await d.change("moved outside", { chat }); assert.equal(await d.tap(s), false);
  await until("the name alone", () => /in a folder named notes outside its projects/.test(words())); assert.doesNotMatch(JSON.stringify(place(s)), /elsewhere|~/);
  assert.equal(await d.tap(s), true, notice(s)); assert.match((await d.ran()).at(-1)!.cwd, /elsewhere\/notes$/);
  // On another machine this phone has no row to hold it against, and the answer says which.
  await d.change("sent out", { chat }); s.setDraft("Over there"); assert.equal(await d.tap(s), false); await until("the machine", () => /^Runs on Far, in \/far on main\. Its folder isn't shown/.test(words()));
  assert.equal(await d.tap(s), true, notice(s)); assert.equal((await d.ran()).at(-1)!.cwd, "far");
  const n = d.ways().length; await d.known(s); s.setDraft("Not any more"); await d.change("phone removed"); assert.equal(await d.tap(s), false); await until("no place", () => place(s) === null); assert.deepEqual([(await d.ran()).length, d.ways().slice(n).filter((w) => w !== "send")], [5, []]);
  // Kept from the desktop itself, by the machine behind it: said the same. Left out of an answer about its own folder: no answer.
  const e = await desk(t), far = await e.tell("chat"); await e.tell("away", { chat: far }); await e.change("far tells no folder"); const x = await e.open(far); assert.equal((await e.known(x)).where.folder, null); x.setDraft("Go on"); assert.equal(await e.tap(x), true, notice(x)); assert.equal((await e.ran()).length, 1);
  const f = await desk(t), own = await f.tell("chat"); f.net.edit = (path, a) => { if (path.startsWith("/node/api/send-target")) a.body.where.folder = null; }; const y = await f.open(own); await until("why not", () => refused(y)); assert.match(refused(y), /can't say for sure/);
});

test("P14 the profile or Git level isn't in force on the other machine: refused, with the desktop to go to, and the words stay", held, async (t) => {
  const d = await desk(t), chat = await d.tell("chat"); await d.tell("away", { chat }); const s = await d.open(chat); await d.known(s); s.setDraft("Go on"); await d.change("git level", { chat });
  assert.equal(await d.tap(s), false); assert.match(notice(s), /^The agent didn't start, but the message can show in the chat with an error\. This chat's profile or Git level was changed on Hub, .* Send its next message from Hub\. Your text is kept\.$/);
  await nap(400); assert.deepEqual([await d.ran(), text(s), d.ways(), s.getSnapshot().draft.unsure], [[], "Go on", ["send"], undefined]);
});

test("P15 General chat has no Git: its first message goes by run, the next one held, at every access", held, async (t) => {
  for (const level of ["phone at admin", "phone at run"]) {
    const d = await desk(t), project = await d.tell("general"); await d.change(level);
    const got = await d.sessions.start({ nodeId: HUB, project, text: "What is a till", confirm: async (s) => s.send({ shown: s.getSnapshot().mode.key }) }); assert.ok(got.ok && got.sent, `${level}: ${JSON.stringify(got)}`);
    const first = (await d.ran())[0]!, s = await d.open(got.chatId), at = await d.known(s); assert.deepEqual([first.branch, at.where.branch], ["", ""]); assert.doesNotMatch(sayPlace(at, "Hub"), / on \.|on undefined/);
    s.setDraft("And more"); assert.equal(await d.tap(s), true, `${level}: ${notice(s)}`); assert.deepEqual([(await d.ran()).map((r) => r.cwd), d.ways()], [[first.cwd, first.cwd], ["sessions", "run", "send"]], level);
  }
});

test("P16 what a message set going stays where it was: a goal's nudge runs there, and not once the chat moved or the phone is shut out", held, async (t) => {
  for (const what of [null, "moved", "branch", "phone removed"]) {
    const d = await desk(t), chat = await d.tell("chat", { at: "tidy" }); await d.tell("goal", { chat }); const s = await d.open(chat); await d.known(s); s.setDraft("the staging key"); assert.equal(await d.tap(s), true, notice(s)); await d.ran();
    if (what) await d.change(what, { chat });
    const end = await d.tell("go_on", { chat }), ran = await d.ran(); assert.equal(end.waited, 1); assert.deepEqual([ran.map((r) => r.cwd), what ? end.goal : ""], [Array(what ? 1 : 3).fill(".worktrees/shop/tidy"), what ? "blocked" : ""], String(what));
    if (what === "moved" || what === "branch") { const seen = () => s.getSnapshot().rows.some((r) => r.k === "end" && r.ending.cause === "held"); await until("that it waits", seen); }
    assert.deepEqual(d.ways(), ["send"]);
  }
});

test("P17 a Butler on another machine: that it may wait is said before, and once a check has ended there the chat says that it waits for you", held, async (t) => {
  const d = await desk(t), chat = await d.tell("chat", { butler: true }), there = await d.tell("away", { chat }), s = await d.open(chat), at = await d.known(s); assert.match(sayPlace(at, "Hub"), /\. When a check it waits for ends, it may need a message from you to go on\.$/);
  const e = await d.tell("chat"); await d.tell("away", { chat: e }); assert.doesNotMatch(sayPlace(await d.known(await d.open(e)), "Hub"), /check/, "not for every chat");
  s.setDraft("Run the checks"); assert.equal(await d.tap(s), true, notice(s)); await d.ran(); assert.equal(await d.tell("verdict", { chat, there }), true);
  assert.equal((await d.ran()).length, 1, "nothing goes on by itself"); await until("the row", () => s.getSnapshot().rows.some((r) => r.k === "end" && r.ending.cause === "held")).catch(async (e: Error) => {
    const n = s.getSnapshot(), page = await d.tell("request", { method: "GET", path: `/node/api/sessions/${chat}?tail=5` });
    const seen = (r: any) => ({ k: r.k, turn: r.turn?.slice?.(0, 6), ...(r.ending ? { cause: r.ending.cause } : {}) }), body = page.body;
    const last = body.turns?.at(-1);
    assert.fail(`${e.message}. On the desktop it ended ${last?.status} ${JSON.stringify(last?.outcome)}, with ${JSON.stringify((body.events ?? []).filter((x: any) => x.turn_id === last?.id).map((x: any) => [x.type, x.message ?? x.text ?? x.result ?? x.error ?? Object.keys(x)])).slice(0, 700)}. The phone: ${n.link}, ${n.turn.state}, ${JSON.stringify(n.rows.map(seen))}`);
  });
  await d.known(s); s.setDraft("Go on then"); assert.equal(await d.tap(s), true, notice(s)); assert.equal((await d.ran()).length, 2);
});

/** The two prompts that aren't typed: what an agent offered, and comments on a design. `shown`: where, by the page that asks for the yes. */
const PROMPTS = ["review", "feedback"] as const;
type Got = { ok: boolean; value?: any; problem?: any };
const value = (r: Got) => { assert.ok(r.ok, JSON.stringify(r.problem)); return r.value; };
async function asked(d: Awaited<ReturnType<typeof desk>>, what: (typeof PROMPTS)[number], chat: string, more: Said = {}) {
  if (what === "review") {
    const words: string = await d.tell("offer", { chat }), { flows } = await d.work(), seen = value(value(await flows.open({ chatId: chat })).offer);
    assert.ok(seen, `no offer shows in ${JSON.stringify(more)}`); const look = () => flows.prepare({ chatId: chat }, { do: "offer", seen }) as Promise<Got>, yes = (p: any): Promise<Got> => flows.commit(p, { confirmed: true, free: true });
    return { words, look, yes, flows, book: null, where: (p: any): string => p.cares.filter((x: string) => x !== REVIEWS_NOW).join(" ") };
  }
  const id = await d.tell("board", { chat, ...more }), { boards } = await d.work(), book = boards.open(HUB, chat, id); await book.refresh();
  return { words: "Make it bigger", look: () => book.review(["c1"], "") as Promise<Got>, yes: (r: any, how = {}): Promise<Got> => book.confirm(r, how), flows: null, book, where: (r: any): string => `Runs on ${r.target.desktop}, in ${r.target.project} on ${r.target.branch}. Folder: ${r.target.folder}` };
}

test("P18 an offered review and design feedback go where their page says, once, with exactly those words", reviewed, async (t) => {
  for (const what of PROMPTS) for (const [at, cwd, branch] of [["shop", "shop", "main"], ["tidy", ".worktrees/shop/tidy", "wt/tidy"], ["till", "shop/packages/till", "main"]] as const) {
    const d = await desk(t), chat = await d.tell("chat", { at }), a = await asked(d, what, chat), shown = value(await a.look()), name = `${what}, ${at}`;
    assert.match(a.where(shown), new RegExp(`Runs on Hub, in /shop on ${branch}\\. Folder: .*/work/${cwd}$`), name);
    value(await a.yes(shown)); const ran = await d.ran();
    assert.deepEqual([ran.map((r) => [r.cwd, r.branch]), d.ways()], [[[cwd, branch]], ["send"]], name); assert.ok(JSON.stringify(ran[0]!.told).includes(JSON.stringify(a.words).slice(1, -1)), name);
    const { body } = d.sent[0]!; assert.deepEqual(Object.keys(body).sort(), ["only_if", "permission_mode", "pick_once", "prompt", "session_id", "target"], name);
    if (a.book) assert.deepEqual([body.prompt, await d.tell("marked")], [shown.text, ["sent"]], name);
    assert.equal((await a.yes(shown)).ok, false); assert.deepEqual([d.ways().length, (await d.ran()).length], [1, 1], `${name}: one yes is one message`);
  }
});

test("P19 changed while an offered review or design feedback is on its way: it runs nowhere, isn't tried again, and is still there to send", reviewed, async (t) => {
  const wrong: string[] = [];
  for (const what of PROMPTS) for (const change of ["sent out", "moved", "branch", "worktree gone", "deleted", "phone lowered", "phone removed"]) for (const when of ["looked at", "underway", "waiting"]) {
    const d = await desk(t), chat = await d.tell("chat", { at: "tidy" }), a = await asked(d, what, chat), shown = value(await a.look());
    if (when === "looked at") await d.change(change, { chat }); else if (when === "waiting") await d.change(change, { chat, when }); else d.net.before = () => d.change(change, { chat });
    const got = await a.yes(shown), ran = await d.ran(), ways = d.ways(), marked = a.book ? await d.tell("marked") : [];
    if (got.ok || ran.length || ways.length > 1 || ways.some((w) => w !== "send") || marked.includes("sent")) wrong.push(`${what}, ${change}, ${when}: ${got.ok ? "ok" : got.problem.kind}, ${ways}, ran ${ran.map((r) => `${r.cwd}@${r.branch}`)} ${marked}`);
  }
  assert.equal(wrong.join("\n"), "");
});

test("P20 a flow's start still goes by run, which no place holds: this is that gap, as it is", held, async (t) => {
  // Newer desktops ask again whether the phone is still let in before `run` starts. The place is still nobody's to hold.
  const asks = readFileSync(`${NEW}/bridge/dashboard/server.py`, "utf8").includes("def _via_run_refusal(");
  const seen: string[] = [];
  for (const change of ["sent out", "moved", "branch", "worktree gone", "phone removed"]) {
    const d = await desk(t), chat = await d.tell("chat", { at: "tidy" }); await d.tell("offer", { chat }); const { flows } = await d.work();
    const plan = value(await flows.prepare({ chatId: chat }, { do: "flow", flow: "fix", prompt: "The till is slow", bold: false, preset: false, replaces: null }));
    await d.change(change, { chat, when: "waiting" }); const got = await flows.commit(plan, { confirmed: true }) as Got, ran = await d.ran();
    seen.push(`${change}: ${got.ok ? "ok" : got.problem.kind}, ${d.ways()[0]}, ${ran[0]?.cwd}@${ran[0]?.branch}`);
  }
  assert.equal(seen.join("\n"), ["sent out: ok, run, far@main", "moved: ok, run, other@main", "branch: ok, run, .worktrees/shop/tidy@another", "worktree gone: ok, run, shop@main", asks ? "phone removed: invalid, run, undefined@undefined" : "phone removed: ok, run, .worktrees/shop/tidy@wt/tidy"].join("\n"));
});

test("P21 no answer, no place, no start yet, or another turn there: said, never sent twice, and never called done when it wasn't", reviewed, async (t) => {
  for (const what of PROMPTS) {
    const make = async (at = "tidy", root = NEW) => { const d = await desk(t, root), chat = await d.tell("chat", { at }); return { d, chat, a: await asked(d, what, chat) }; };
    const again = async ({ a }: Awaited<ReturnType<typeof make>>, shown: any) => { if (a.book) { await a.book.check(); return a.book.get().outcome?.k; } const f = await a.flows!.find(shown); return f.state; };
    // The phone never hears: looked up, not repeated.
    let k = await make(), shown = value(await k.a.look()); k.d.net.lose = "/send";
    let got = await k.a.yes(shown); await k.d.ran();
    if (k.a.book) assert.ok(["found", "unsure"].includes(got.value.k)); else assert.equal(got.problem.kind, "uncertain");
    assert.equal(await again(k, shown), k.a.book ? "found" : "unknown", what); assert.deepEqual([k.d.ways(), (await k.d.ran()).length], [["send"], 1], what);
    // Taken and not begun, once it begins and once it is refused after all.
    for (const [change, end] of [["slow", k.a.book ? "found" : "looks_done"], ["slow, then branch", k.a.book ? "unsure" : "unknown"]] as const) {
      const s = await make(), p = value(await s.a.look()); await s.d.change(change, { chat: s.chat, when: "last" }); got = await s.a.yes(p);
      assert.equal(s.a.book ? got.value.k : got.problem.kind, s.a.book ? "unsure" : "uncertain", `${what}, ${change}`);
      const ran = (await s.d.ran()).length; assert.deepEqual([ran, await again(s, p), s.d.ways()], [change === "slow" ? 1 : 0, end, ["send"]], `${what}, ${change}`);
      if (s.a.book) assert.deepEqual(await s.d.tell("marked"), [ran ? "sent" : "open"]);
    }
    // The desktop thinks it belongs elsewhere.
    k = await make(); shown = value(await k.a.look()); await k.d.change("suggests"); got = await k.a.yes(shown); assert.equal(got.ok, false); assert.deepEqual(await k.d.ran(), []);
    if (k.a.book) { const held = k.a.book.get().review!; assert.equal(held.held, "Another subject"); value(await k.a.yes(held, { force: true })); assert.deepEqual([(await k.d.ran()).map((r) => r.cwd), k.d.sent.map((x) => !!x.body.target)], [[".worktrees/shop/tidy"], [true, true]]); }
    // A chat on another machine takes neither, as before.
    k = await make(); shown = value(await k.a.look()); await k.d.change("sent out", { chat: k.chat }); assert.equal((await k.a.look()).ok, false); assert.equal((await k.a.yes(shown)).ok, false); assert.deepEqual([k.d.ways(), await k.d.ran()], [[], []]);
    // Another turn began: a review waits, and comments go to that very turn or card, by the routes they had.
    k = await make(); shown = value(await k.a.look()); let job = await k.d.tell("works", { chat: k.chat }); assert.equal((await k.a.yes(shown)).ok, false); assert.deepEqual([k.d.ways(), await k.d.tell("waits", { chat: k.chat })], [[], 0]);
    if (k.a.book) {
      shown = value(await k.a.look()); value(await k.a.yes(shown)); assert.deepEqual(k.d.ways(), [`run/${job}/steer`]);
      k = await make(); job = await k.d.tell("works", { chat: k.chat, asks: true }); shown = value(await k.a.look()); value(await k.a.yes(shown)); assert.deepEqual([k.d.ways(), (await k.d.tell("said_to", { chat: k.chat })).pending], [[`run/${job}/respond`], 0]);
    }
    if (OLD) { k = await make("shop", OLD); const no = await k.a.look(); assert.equal(no.ok, false); assert.match(no.problem.message, /^Hub can't check yet/, what); assert.deepEqual([k.d.ways(), await k.d.ran()], [[], []]); }
  }
});

test("P35 comments for a turn that runs: taken, refused or not known, as it is. While it isn't known the same comments go nowhere again, not to that turn and not as a new one", reviewed, async (t) => {
  const seen: unknown[] = [], want: unknown[] = [];
  for (const root of [NEW, ...(BEFORE ? [BEFORE] : [])]) for (const [on, how, ends, has] of [
    ["claude", "yes", "taken", 1], ["codex", "yes", "taken", 1], ["claude", "ended", "refused", 0], ["codex", "refused", "in doubt", 0], ["codex", "no answer", "in doubt", 1],
  ] as const) {
    const d = await desk(t, root), chat = await d.tell("chat"), a = await asked(d, "feedback", chat), book = a.book!, name = `${root === NEW ? "new" : "before"}, ${on}, ${how}`;
    await d.tell("works", { chat, on }); if (how !== "ended") await d.tell("steers", { how });
    const shown = value(await a.look()); assert.equal(shown.way.k, "steer", name); if (how === "ended") { d.net.at = "/steer"; d.net.before = () => d.tell("over", { chat }); }
    const got = await a.yes(shown), is = !got.ok ? "refused" : got.value.k === "unsure" ? "in doubt" : got.value.k, first = d.ways().length;
    let more: unknown = "-", ran: unknown = "-", then: unknown = "-";
    if (ends === "in doubt") {
      const again = async () => { await book.refresh(); const r = await a.look(); if (r.ok) await a.yes(r.value, { again: true }); return r.ok ? "a review" : r.problem.kind === "not_done" && r.problem.why; };
      const running = await again(); await d.tell("over", { chat }); const over = await again(); more = [running, over, d.ways().length - first]; ran = (await d.ran()).length;
      // A person says that they looked. That sends nothing and marks nothing, and a new review is what sends.
      const n = d.ways().length; book.dismiss(); await nap(50); then = [d.ways().length - n, book.get().outcome, await d.tell("marked")];
    }
    const last = [name, is, (await d.tell("said_to", { chat })).got.length, d.sent[0]?.body.unsure ?? "unsaid", more, ran, then]; t.diagnostic(`typed, feedback ${JSON.stringify(last)}`); seen.push(last);
    want.push([name, ends, has, true, ends === "in doubt" ? ["doubt", "doubt", 0] : "-", ends === "in doubt" ? 0 : "-", ends === "in doubt" ? [0, null, ["open"]] : "-"]);
  }
  assert.deepEqual(seen, want);
});


// ── Comparison only ──────────────────────────────────────────────────────────
// What the phone sent before (e120235c and earlier), as it is on a desktop that checks nothing but the place. Its own clients don't send this any more.

test("P23 before: a mode that goes along with `send` is for that turn alone, over whatever the chat is in by then, and nothing can ask for a turn only if it still is", before, async (t) => {
  const seen: string[] = [];
  for (const [is, along, to] of [["default", undefined, "bypassPermissions"], ["acceptEdits", undefined, "plan"], ["default", "default", "bypassPermissions"], ["acceptEdits", "acceptEdits", "plan"], ["plan", "plan", "bypassPermissions"], ["default", "wrong", null]] as const) {
    const d = await desk(t, BEFORE), chat = await d.tell("chat", { mode: is }), { body: { target } } = await d.tell("request", { method: "GET", path: `/node/api/send-target?session_id=${chat}` });
    await d.change("mode", { chat, mode: to, when: "waiting" });
    const got = await d.tell("request", { method: "POST", path: "/node/api/send", body: { session_id: chat, target, prompt: "Go on", pick_once: true, ...(along ? { permission_mode: along } : {}) } });
    seen.push(`${is}, ${along ?? "none"} along, then ${to}: ${got.status}, ran in ${(await d.ran()).map((r) => r.mode)}, chat in ${(await d.tell("row", { chat })).permission_mode}`);
  }
  const d = await desk(t, BEFORE), chat = await d.tell("chat"), { body: { target, only_if } } = await d.tell("request", { method: "GET", path: `/node/api/send-target?session_id=${chat}&only_if=1` });
  assert.equal(only_if, undefined, "asked for more, it answers as before");
  const got = await d.tell("request", { method: "POST", path: "/node/api/send", body: { session_id: chat, target, prompt: "Go on", pick_once: true, permission_mode: "default", only_if: { v: 1, turn: null, at: "a", runs: "r" } } }); seen.push(`only_if: ${got.status} ${got.body.why}, ran ${(await d.ran()).length}`);
  assert.equal(seen.join("\n"), ["default, none along, then bypassPermissions: 200, ran in bypassPermissions, chat in bypassPermissions", "acceptEdits, none along, then plan: 200, ran in plan, chat in plan", "default, default along, then bypassPermissions: 200, ran in default, chat in bypassPermissions",
    "acceptEdits, acceptEdits along, then plan: 200, ran in acceptEdits, chat in plan", "plan, plan along, then bypassPermissions: 200, ran in plan, chat in bypassPermissions", "default, wrong along, then null: 400, ran in , chat in default", "only_if: 400 not_plain, ran 0"].join("\n"));
});

test("P24 before: a turn that came and went, another model and another page aren't noticed", before, async (t) => {
  for (const change of ["another turn", "model", "page"]) {
    const d = await desk(t, BEFORE), chat = await d.tell("chat"); await d.tell("offer", { chat }); await d.tell("board", { chat });
    const { body: { target } } = await d.tell("request", { method: "GET", path: `/node/api/send-target?session_id=${chat}` }); await d.change(change, { chat, when: "waiting" });
    const got = await d.tell("request", { method: "POST", path: "/node/api/send", body: { session_id: chat, target, prompt: "Reviewed", pick_once: true, permission_mode: "default" } });
    assert.deepEqual([got.status, (await d.ran()).filter((r) => JSON.stringify(r.told).includes("Reviewed")).map((r) => r.model)], [200, [change === "model" ? "opus" : ""]], change);
  }
});

// ── As the app is ────────────────────────────────────────────────────────────

test("P25 a desktop that doesn't check what was reviewed: the app starts neither there, says where it can be done, and changes nothing", before, async (t) => {
  const says = /^Hub can't check yet, as (it starts a review|a message starts a turn there), that .* Nothing was sent\. .*(Start it|Send the feedback) on Hub\.$/, wrong: string[] = [];
  for (const root of OLD ? [BEFORE, OLD] : [BEFORE]) for (const [what, mode] of [["review", "plan"], ["review", "default"], ["review", null], ["feedback", "plan"], ["feedback", "default"], ["feedback", "bypassPermissions"]] as const) {
    const name = `${what}, ${mode}, ${root === BEFORE ? "before" : "older"}`, d = await desk(t, root), chat = await d.tell("chat", { mode }), s = await d.open(chat); s.setDraft("My own words");
    const a = await asked(d, what, chat); await nap(700); // the draft is stored a moment later
    const tray = d.controls.trays.of(HUB, chat); if (what === "review") await d.controls.trays.add(HUB, chat, [{ name: "a.txt", mime: "text/plain", size: 2, read: async () => "aGk=" }]);
    const all = async () => JSON.stringify([[...d.kept], tray.get().files, a.book?.get().comments, await d.tell("row", { chat }), await d.tell("turns", { chat })]), was = await all(), got = await a.look();
    if (got.ok || !says.test(got.problem.message)) wrong.push(`${name}: ${got.ok ? "shown" : got.problem.message}`);
    const now = await all();
    if (now !== was || text(s) !== "My own words" || a.book?.get().outcome) wrong.push(`${name}: ${was} -> ${now}`);
    if (d.sent.length || (await d.ran()).length || d.asks.some((p) => p.includes("only_if")) || d.controls.blocked(HUB, chat) !== null || (what === "feedback" && (await d.tell("marked"))[0] !== "open")) wrong.push(`${name}: sent ${d.ways()}, held ${d.controls.blocked(HUB, chat)}`);
    if (a.book) { const noted = await a.book.review(["c1"], "And calmer"); if (noted.ok || !/only on this phone, so type it again there\. Send/.test((noted.problem as Said).message)) wrong.push(`${name}: the note`); }
    if (root === BEFORE && what === "feedback" && mode === "default") { await d.known(s); assert.equal(await d.tap(s), true, notice(s)); assert.deepEqual([d.ways(), (await d.ran()).length], [["send"], 1], "a typed message goes as before"); }
  }
  assert.equal(wrong.join("\n"), "");
  // To a turn that runs, or its question, feedback goes as before. One that has ended by the yes starts no new one.
  for (const how of ["runs", "asks", "ended"]) {
    const d = await desk(t, BEFORE), chat = await d.tell("chat"), a = await asked(d, "feedback", chat), job = await d.tell("works", { chat, asks: how === "asks" }), shown = value(await a.look());
    if (how === "ended") await d.tell("over", { chat });
    const got = await a.yes(shown); assert.equal(got.ok, how !== "ended", how); assert.deepEqual(d.ways(), how === "ended" ? [] : [`run/${job}/${how === "asks" ? "respond" : "steer"}`], how);
    if (how === "ended") { assert.equal(got.problem.why, "unchecked"); assert.deepEqual([a.book!.get().review?.text, await d.tell("marked")], [shown.text, ["open"]], "what was reviewed is still there"); }
    assert.deepEqual(await d.ran(), [], how);
  }
  // On another machine both are refused as before, by the words from before, on either desktop.
  for (const root of able ? [BEFORE, NEW] : [BEFORE]) for (const what of PROMPTS) { const d = await desk(t, root), chat = await d.tell("chat"), a = await asked(d, what, chat); await d.change("sent out", { chat }); const got = await a.look(); assert.ok(!got.ok); assert.ok(what === "review" ? /turns run on another machine/.test(got.problem.message) : got.problem.why === "elsewhere", what); assert.deepEqual([d.ways(), await d.ran()], [[], []]); }
});

test("P26 on a desktop that checks, both run once in the chat's own mode, any of them, with that desktop's first word, and nothing stays on the chat", reviewed, async (t) => {
  // A chat without a mode of its own runs in that desktop's default, which is auto.
  for (const what of PROMPTS) for (const mode of ["default", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions", null]) {
    const name = `${what}, ${mode}`, d = await desk(t), chat = await d.tell("chat", { mode }), a = await asked(d, what, chat), was = await d.tell("row", { chat }); d.asks.length = 0;
    const words: any[] = []; d.net.edit = (path, got) => { if (path.includes("only_if")) words.push(got.body.only_if); };
    const shown = value(await a.look()), first = d.asks.findIndex((p) => p === `/node/api/send-target?session_id=${chat}&only_if=1`), read = d.asks.findIndex((p) => p.startsWith(`/node/api/sessions/${chat}`) || p.includes("session/brief") || p.includes("session/settings") || p.endsWith("chat/design"));
    assert.ok(first >= 0 && read > first, `${name}: its word comes before all that is shown: ${d.asks}`);
    assert.equal(a.book ? shown.target.mode : shown.runs.mode, mode ?? "auto", name);
    value(await a.yes(shown)); const ran = await d.ran(), { body, path } = d.sent[0]!, { design, ...word } = body.only_if;
    assert.deepEqual([ran.map((r) => r.mode), d.ways(), path, body.permission_mode, body.pick_once, word], [[mode ?? "auto"], ["send"], "send", mode ?? "auto", true, words[0]], name);
    if (a.book) { assert.deepEqual([design.board, design.pages.map((p: Said) => [p["name"], p["version"], typeof p["hash"]])], ["till", [["Start", 1, "string"]]], name); assert.equal(word.turn, null, "no turn yet, and that is said"); } else assert.deepEqual([design, word.turn], [undefined, shown.ask.seen.turnId], name);
    assert.deepEqual(await d.tell("row", { chat }), was, `${name}: the chat's own settings stay`);
    assert.equal((await a.yes(shown)).ok, false); assert.equal((await d.ran()).length, 1, name);
  }
});

test("P27 anything reviewed that is different by then: nothing runs, nothing is tried again, and what was changed stays as somebody set it", reviewed, async (t) => {
  const wrong: string[] = [], said_ = new Map<string, string>();
  for (const what of PROMPTS) for (const [change, more] of [["another turn", {}], ["background", {}], ["mode", { mode: "plan" }], ["mode", { mode: "bypassPermissions" }], ["model", {}], ["login", {}], ["profile", {}], ["role", {}], ["git level", {}], ...(what === "feedback" ? [["page", {}] as const] : [])] as const) for (const when of ["looked at", "waiting", "last"]) {
    if (when === "last" && ["another turn", "background"].includes(change)) continue; // its slot is taken by then
    const name = `${what}, ${change} ${JSON.stringify(more)}, ${when}`, d = await desk(t), chat = await d.tell("chat", { mode: "acceptEdits" }), a = await asked(d, what, chat), s = await d.open(chat); s.setDraft("My own words");
    const shown = value(await a.look()); await d.change(change, { chat, ...more, ...(when === "looked at" ? {} : { when }) });
    const got = await a.yes(shown), ran = (await d.ran()).filter((r) => !JSON.stringify(r.told).includes("Something else")), row = await d.tell("row", { chat });
    // Taken and refused at the last moment, the phone may not know yet. It never says that it ran.
    const sure = got.ok ? got.value?.k === "unsure" : true;
    // What the person is told, against whether the chat there has a turn of it. Only one from before the message left may say that nothing went.
    const asked_ = d.sent.at(-1)?.body.prompt, there = asked_ ? ((await d.tell("turns", { chat })) as string[]).filter((p) => p === asked_).length : 0;
    const unsure = got.ok || got.problem.kind === "uncertain", words = got.ok ? outcomeLine(got.value, "Hub") : what === "feedback" ? sayBoardProblem(got.problem, "Hub") : actWords(unsure ? { phase: "unsure", plan: shown, looking: false, fate: null } : { phase: "failed", plan: shown, problem: got.problem }).text;
    said_.set(`${what}, ${when}: ${unsure ? "not known" : "refused"}, ${there} turn there: ${words}`, name);
    if (unsure ? /nothing (was|is) (sent|started|changed)|not sent|: done/i.test(words) : when === "looked at" ? there || !/nothing (was|is) (sent|started|changed)|not sent/i.test(words) : !words.includes(NOT_STARTED) || /nothing (was|is) (sent|started|changed)|not sent/i.test(words)) wrong.push(`${name}: it says “${words}”, with ${there} turn there`);
    if (!sure || ran.length || d.ways().length !== (when === "looked at" ? 0 : 1) || d.ways().some((w) => w !== "send")) wrong.push(`${name}: ${JSON.stringify(got).slice(0, 200)}, ran ${ran.map((r) => r.mode)}, ${d.ways()}`);
    if (change === "mode" && row.permission_mode !== (more as Said)["mode"] || change === "model" && row.model !== "opus") wrong.push(`${name}: the chat lost its new setting`);
    if (text(s) !== "My own words" || (a.book && (await d.tell("marked"))[0] !== "open")) wrong.push(`${name}: the draft or a comment`);
  }
  for (const x of said_.keys()) t.diagnostic(x);
  assert.equal(wrong.join("\n"), "");
});

test("P28 an answer that isn't exactly that word, or none: nothing is sent", reviewed, async (t) => {
  const edits: [string, (b: any) => void][] = [["none", (b) => { delete b.only_if; }], ["null", (b) => { b.only_if = null; }], ["another version", (b) => { b.only_if.v = 2; }], ["no turn said", (b) => { delete b.only_if.turn; }], ["an empty turn", (b) => { b.only_if.turn = ""; }], ["another turn", (b) => { b.only_if.turn = "f".repeat(32); }], ["no seal", (b) => { b.only_if.at = ""; }], ["a number", (b) => { b.only_if.runs = 5; }], ["more than this app knows", (b) => { b.only_if.also = "x"; }], ["busy all the same", (b) => { b.busy = true; }], ["another machine", (b) => { b.where.machine.here = false; b.target.there = "x"; }]];
  for (const what of PROMPTS) for (const [name, edit] of [...edits, ["not listed", null] as const]) {
    const d = await desk(t); d.net.edit = (path, got) => { if (edit === null) { if (path === "/node/info") got.body.features = ["run_target"]; } else if (path.includes("only_if=1")) edit(got.body); };
    const chat = await d.tell("chat"), a = await asked(d, what, chat), got = await a.look();
    assert.equal(got.ok, false, `${what}, ${name}`); assert.deepEqual([d.ways(), await d.ran()], [[], []], `${what}, ${name}`);
  }
  // Chats nobody can answer for.
  for (const what of PROMPTS) for (const kind of ["an editor's", "no login"]) {
    if (what === "review" && kind === "an editor's") continue; // P30
    const d = await desk(t), chat = await d.tell("chat", kind === "an editor's" ? { origin: "vscode" } : {}); if (kind === "no login") await d.change("login", { email: "" });
    const a = await asked(d, what, chat), got = await a.look(); assert.equal(got.ok, false, kind); assert.match(got.problem.message, /can't check everything you reviewed.*Do it on Hub/, kind); assert.deepEqual([d.ways(), await d.ran()], [[], []]);
  }
});

test("P29 what is frozen in the words and what they only point to", reviewed, async (t) => {
  // A comment changed after the last look: the reviewed words go, and the changed one stays open.
  let d = await desk(t), chat = await d.tell("chat"), a = await asked(d, "feedback", chat), shown = value(await a.look()); d.net.before = () => d.change("comment", { chat });
  const got = value(await a.yes(shown)); assert.deepEqual([(await d.ran()).length, got.marks, await d.tell("marked")], [1, "some", ["open"]]); assert.ok(JSON.stringify((await d.ran())[0]!.told).includes("Make it bigger"));
  // Changed before it: stopped on the phone.
  d = await desk(t); chat = await d.tell("chat"); a = await asked(d, "feedback", chat); shown = value(await a.look()); await d.change("comment", { chat }); assert.equal((await a.yes(shown)).ok, false); assert.deepEqual([d.ways(), a.book!.get().review?.changed], [[], ["a comment"]]);
  // This is a gap, as it is: a picture that the page points to is in neither the version nor the hash.
  d = await desk(t); chat = await d.tell("chat"); a = await asked(d, "feedback", chat); shown = value(await a.look()); d.net.before = () => d.change("picture", { chat }); value(await a.yes(shown)); assert.equal((await d.ran()).length, 1);
  // A page at an address is only pointed to. The desktop's own look at that address is replaced in real_send.py: this is the phone's refusal alone.
  for (const [more, says] of [[{ url: "http://localhost:3000/" }, /is at an address/]] as const) { d = await desk(t); chat = await d.tell("chat"); a = await asked(d, "feedback", chat, more); const no = await a.look(); assert.equal(no.ok, false); assert.match(no.problem.message, says); assert.deepEqual([d.ways(), await d.ran()], [[], []]); }
  // Something added, and no comment: the page on screen is what it is about.
  d = await desk(t); chat = await d.tell("chat"); a = await asked(d, "feedback", chat); shown = value(await a.book!.review([], "Calmer")); value(await a.yes(shown)); assert.deepEqual([d.sent[0]!.body.only_if.design.pages.map((p: Said) => p["name"]), (await d.ran()).length], [["Start"], 1]);
});

test("P30 an offered review in an editor's chat: that desktop's own reader never shows one, and one that shows all the same doesn't start", reviewed, async (t) => {
  // The reader's own answer to a transcript in which the agent used the tool: a tool, and no offer.
  let d = await desk(t), e = await d.tell("editors"); assert.deepEqual([e.events[0], e.events.some((x: string[]) => x[0] === "offer")], [["tool", "mcp__mystical__offer_review"], false]);
  let { flows } = await d.work(); const none = value(await flows.open({ chatId: e.chat })); assert.equal(value(none.offer), null, "nothing to press"); assert.deepEqual([d.ways(), await d.ran()], [[], []]);
  // The same offer in two chats, one of them an editor's by an invented reader. Shown in both, it starts in the other alone.
  d = await desk(t); const own = await d.tell("chat"), words = await d.tell("offer", { chat: own }); e = await d.tell("editors", { like: own }); ({ flows } = await d.work());
  const [there, here] = [value(value(await flows.open({ chatId: e.chat })).offer), value(value(await flows.open({ chatId: own })).offer)]; assert.ok(there, "the offer shows in the editor's chat"); assert.deepEqual([there.prompt, there], [words, here]);
  const got = await flows.prepare({ chatId: e.chat }, { do: "offer", seen: there }) as Got; assert.equal(got.ok, false); assert.match(got.problem.message, /can't check everything you reviewed.*Do it on Hub.*Nothing was sent/); assert.deepEqual([d.ways(), await d.ran()], [[], []]);
  value(await flows.commit(value(await flows.prepare({ chatId: own }, { do: "offer", seen: here })), { confirmed: true })); assert.deepEqual([d.sent.map((x) => x.body.session_id), (await d.ran()).length], [[own], 1]);
});

test("P31 the desktop's default mode changes after the look, in a chat with none of its own: nothing starts in either mode", reviewed, async (t) => {
  for (const what of PROMPTS) {
    // Unchanged, it starts, with the mode of the page on the command line.
    let d = await desk(t), chat = await d.tell("chat", { mode: null }), a = await asked(d, what, chat), shown = value(await a.look()); const mode = (r: any) => (a.book ? r.target.mode : r.runs.mode);
    assert.equal(mode(shown), "auto"); value(await a.yes(shown)); assert.deepEqual([(await d.ran()).map((r) => r.mode), d.sent[0]!.body.permission_mode], [["auto"], "auto"], what);
    for (const to of ["plan", "default", "bypassPermissions"]) for (const when of ["looked at", "underway", "waiting", "last"]) {
      const name = `${what}, auto to ${to}, ${when}`; d = await desk(t); chat = await d.tell("chat", { mode: null }); a = await asked(d, what, chat); shown = value(await a.look()); assert.equal(mode(shown), "auto", name);
      const go = (x: Said = {}) => d.change("default mode", { chat, mode: to, ...x }); if (when === "underway") d.net.before = () => go(); else await go(when === "looked at" ? {} : { when });
      const got = await a.yes(shown); assert.ok(!got.ok || got.value?.k === "unsure", name); assert.deepEqual([await d.ran(), d.ways(), (await d.tell("row", { chat })).permission_mode], [[], when === "looked at" ? [] : ["send"], null], name);
      if (a.book) assert.deepEqual(await d.tell("marked"), ["open"], name);
      if (when === "looked at") assert.equal(mode(value(await a.look())), to, `${name}: the change is real, and a new look shows it`);
    }
  }
});

test("P32 a chosen drawing starts no turn, with words or without. All of it stays, and one that isn't chosen is in nobody's way", reviewed, async (t) => {
  const says = "One of the chosen comments is a drawing on “Start”. Its marks stay on the board and can change before the agent looks at them. Nothing was sent. Your comments stay on the board. Choose a plain comment in place of the drawing, or send the feedback on Hub.", noted = " What you added here is only on this phone, so type it again there.";
  for (const words of ["", "Move this down"]) {
    const d = await desk(t), chat = await d.tell("chat"), a = await asked(d, "feedback", chat, { draw: true, words, beside: true }), book = a.book!, was = JSON.stringify(book.get().comments);
    for (const [ids, note] of [[["c1"], ""], [["c1"], "And calmer"], [["c1", "c2"], ""]] as const) {
      const got = await book.review(ids, note) as Got; assert.equal(got.ok, false); assert.deepEqual([got.problem.why, sayBoardProblem(got.problem, "Hub")], ["unchecked", says + (note ? noted : "")], `"${words}", ${ids}`);
    }
    await book.refresh(); assert.deepEqual([JSON.stringify(book.get().comments), book.get().review, await d.tell("marked"), d.ways(), await d.ran()], [was, null, ["open", "open"], [], []], words);
  }
  // A plain comment beside a drawing goes, and says nothing of it. With both chosen neither does.
  const d = await desk(t), chat = await d.tell("chat"), a = await asked(d, "feedback", chat, { beside: true }), both = await a.book!.review(["c1", "c2"], "") as Got; assert.equal(both.ok, false); assert.deepEqual([d.ways(), await d.tell("marked")], [[], ["open", "open"]]);
  const shown = value(await a.look()); value(await a.yes(shown)); const told = JSON.stringify((await d.ran()).map((r) => r.told)); assert.deepEqual([(await d.ran()).length, told.includes("Make it bigger"), /drew|Round this/.test(told), await d.tell("marked")], [1, true, false, ["sent", "open"]]);
  // Into a turn that runs, or as its answer, a drawing goes as before. Over by the yes, it starts none, and the review stays.
  for (const how of ["runs", "asks", "ended"]) {
    const d = await desk(t), chat = await d.tell("chat"), a = await asked(d, "feedback", chat, { draw: true, words: "Move this down" }), job = await d.tell("works", { chat, asks: how === "asks" }), first = value(await a.look()); let shown = first; assert.equal(checkedLine(shown), null);
    // Marks moved since the look stop it on the phone, as before, and the new review can go.
    if (how === "runs") { await d.change("marks", { chat, words: "Move this down" }); assert.equal((await a.yes(shown)).ok, false); shown = a.book!.get().review; assert.deepEqual([shown.changed, d.ways()], [["a comment"], []]); }
    if (how === "ended") await d.tell("over", { chat });
    if (how !== "ended") { const again = await a.yes(shown); assert.equal(again.ok, true, how); assert.deepEqual(d.ways(), [`run/${job}/${how === "asks" ? "respond" : "steer"}`]); assert.match(JSON.stringify(d.sent[0]!.body), /I drew around .*Move this down/); }
    else { const got = await a.yes(shown); assert.deepEqual([got.ok, sayBoardProblem(got.problem, "Hub"), a.book!.get().review?.text, await d.tell("marked"), d.ways()], [false, says, shown.text, ["open"], []]); }
    assert.deepEqual(await d.ran(), [], how);
  }
});

test("P33 before the yes both say what is checked and what isn't, and an offered review shows every word the agent gets", reviewed, async (t) => {
  let d = await desk(t), chat = await d.tell("chat", { at: "tidy", mode: "acceptEdits" }), a = await asked(d, "review", chat), shown = value(await a.look());
  assert.equal(toldOf(shown), a.words); assert.match(toldOf(shown), /the till[^]*fix the ones that are real/); assert.ok(shown.cares.includes(REVIEWS_NOW)); assert.match(a.where(shown), /Runs on Hub, in \/shop on wt\/tidy/); assert.equal(shown.runs.mode, "acceptEdits");
  assert.equal(lastLook(shown, "Hub"), "Hub is read once more when you press. If the offer, the chat's last turn or its settings changed since you looked, nothing is sent. If Hub finds such a change only once it has the message, the agent doesn't start, but the message can show in the chat with an error. Changed files alone don't stop a review.");
  assert.equal(DRAWINGS_HERE, "Drawing on a page and changing its values is done at the desktop. Those show up here, and can be sent from here. A drawing can go into a turn that runs, or answer its question, but it can't start a new turn.");
  value(await a.yes(shown)); assert.deepEqual([d.sent[0]!.body.prompt, (await d.ran()).map((r) => [r.mode, r.branch])], [toldOf(shown), [["acceptEdits", "wt/tidy"]]]);
  d = await desk(t); chat = await d.tell("chat"); a = await asked(d, "feedback", chat); shown = value(await a.look());
  assert.equal(checkedLine(shown), "The agent works with the files as they are when it starts. Hub checks then that the HTML of the page is still what you reviewed. Pictures, styles and other files it uses aren't checked, and can have changed.");
});

test("P34 a typed message refused before anything was written, at the last moment, and with no answer: what is there, and what the person is told", held, async (t) => {
  const prompts = (s: ChatSession) => s.getSnapshot().rows.filter((r) => r.k === "prompt").map((r) => (r as { text?: string }).text), claims = /not sent|nothing was sent/i;
  // This phone saw it before the message left.
  {
    const d = await desk(t), chat = await d.tell("chat", { at: "tidy" }), s = await d.open(chat); await d.known(s); s.setDraft("Go on");
    assert.equal(await s.send({ shown: s.getSnapshot().mode.key, place: "from another look" }), false);
    assert.deepEqual([d.ways(), await d.tell("turns", { chat }), await d.ran(), text(s)], [[], [], [], "Go on"]); assert.match(notice(s), /^Not sent: /);
  }
  for (const when of ["first", "last"] as const) {
    const d = await desk(t), chat = await d.tell("chat", { at: "tidy" }), s = await d.open(chat); await d.known(s); s.setDraft("Go on");
    // "first": the desktop's own first look refuses it, and nothing of it is written. "last": it is written, and refused before its agent.
    if (when === "first") d.net.before = () => d.change("sent out", { chat }); else await d.change("branch", { chat, when });
    assert.equal(await d.tap(s), false); const said = notice(s), there = await d.tell("turns", { chat });
    t.diagnostic(`typed, ${when}: ${JSON.stringify(there)} there, “${said}”`);
    assert.deepEqual([there, await d.ran(), d.ways(), text(s)], [when === "last" ? ["Go on"] : [], [], ["send"], "Go on"], when);
    assert.ok(said.startsWith(NOT_STARTED) && !claims.test(said) && said.endsWith("Your text is kept."), `${when}: ${said}`);
    if (when === "last") await until("the message in the chat", () => prompts(s).includes("Go on"));
    await nap(1500); assert.deepEqual([d.ways(), text(s)], [["send"], "Go on"], "never again by itself, and the words wait for a person");
  }
  const d = await desk(t), chat = await d.tell("chat", { at: "tidy" }), s = await d.open(chat); await d.known(s); s.setDraft("Go on");
  d.net.lose = "send"; d.net.edit = (path, got) => { if (d.ways().length && path.includes(`sessions/${chat}`)) { got.status = 500; got.body = { error: "x" }; } };
  assert.equal(await d.tap(s), false); const said = notice(s); t.diagnostic(`typed, no answer: ${JSON.stringify(await d.tell("turns", { chat }))} there, “${said}”`);
  assert.match(said, /No answer came back/); assert.ok(!claims.test(said) && !said.includes("didn't start"), said); assert.ok(s.getSnapshot().draft.unsure && text(s) === "Go on");
  assert.deepEqual([d.ways(), (await d.ran()).length], [["send"], 1], "it did run, which the phone doesn't know");
});
