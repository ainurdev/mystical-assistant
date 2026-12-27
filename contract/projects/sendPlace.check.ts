/**
 * MYSTICAL_DESKTOP=<a checkout with bridge/run_target.py> node --import ./shared/themes/extless.mjs --test contract/projects/sendPlace.check.ts
 *
 * A typed message to a chat that is there already: it runs once where the phone said it would, or nowhere. The app's own
 * clients, put together as App.tsx does, against real_send.py: two invented desktops made of the desktop's own code, whose
 * agents only write down where they were started. Without MYSTICAL_DESKTOP only the older desktop is asked, which is this checkout's
 * own bridge as long as it has no run_target. `d.ran()` is what counts, never an answer alone.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";
import { createPhoneControls } from "../../mobile/src/controls/phone.ts";
import { queueTargetFrom } from "../../mobile/src/controls/queue.ts";
import { quietLink, ruleless } from "../../mobile/src/data/quiet.ts";
import { createMystical, withholdReceived, type NodeLink } from "../../shared/node/index.ts";
import { pinWorktrees } from "../../shared/projects/index.ts";
import { createSessions, type ChatSession, type KeyValue } from "../../shared/sessions/index.ts";

type Said = Record<string, any>;
const HUB = "a1".repeat(16), FAR = "b2".repeat(16), PHONE = "f0".repeat(16), HERE = fileURLToPath(new URL("../..", import.meta.url));
const NEW = process.env["MYSTICAL_DESKTOP"] ?? HERE, able = existsSync(`${NEW}/bridge/run_target.py`), OLD = existsSync(`${HERE}/bridge/run_target.py`) ? null : HERE;
const held = { skip: able ? false : "MYSTICAL_DESKTOP names no desktop with run_target" };
const nap = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
async function until(what: string, f: () => unknown, ms = 12000): Promise<void> {
  for (const end = Date.now() + ms; !f(); await nap(20)) if (Date.now() > end) assert.fail(`never came: ${what}`);
}

async function desk(t: TestContext, root = NEW) {
  const p = spawn("python3", ["-B", `${HERE}/contract/projects/real_send.py`, root], { stdio: ["pipe", "pipe", process.env["SEND_LOUD"] ? "inherit" : "ignore"] });
  const wait = new Map<number, (m: Said) => void>();
  createInterface({ input: p.stdout }).on("line", (l) => { const m = JSON.parse(l) as Said; wait.get(m["n"])?.(m); });
  let n = 0;
  const tell = (what: string, x: Said = {}): Promise<any> => new Promise((ok, no) => {
    if (p.stdin.writableEnded) return; // a chat still looks around when its test is over
    const k = ++n;
    wait.set(k, (m) => (m["error"] ? no(new Error(`${what}: ${m["error"]}`)) : ok(m["ok"])));
    p.stdin.write(`${JSON.stringify({ n: k, do: what, ...x })}\n`);
  });
  const sent: { path: string; body: any }[] = [], net: { lose: string; edit?: (path: string, got: { status: number; body: any }) => void } = { lose: "" };
  const wire = { async request(r: { method: string; path: string; body?: unknown }) {
    if (r.method === "POST" && !/session\/(settings|choices)$/.test(r.path)) sent.push({ path: r.path.replace("/node/api/", ""), body: r.body });
    const got = await tell("request", { method: r.method, path: r.path, body: r.body });
    if (net.lose && r.method === "POST" && r.path.endsWith(net.lose)) { net.lose = ""; throw Object.assign(new Error("no_reply"), { code: "no_reply" }); }
    net.edit?.(r.path, got);
    return got;
  } } as unknown as NodeLink;
  const kept = new Map<string, string>(), storage: KeyValue = { getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => { kept.set(k, v); }, removeItem: async (k) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] };
  const pairing = { self: async () => ({ deviceId: PHONE, name: "Phone" }), list: async () => [{ id: HUB, name: "Hub", endpoint: { transport: "lan", host: "x", port: 1 } }] } as unknown as Parameters<typeof createMystical>[0]["pairing"];
  const placed = withholdReceived(quietLink(wire)), pins = pinWorktrees(placed, storage), base = createMystical({ link: ruleless(pins.link), pairing });
  const controls = createPhoneControls({ app: base, queueTarget: queueTargetFrom(pins), lists: placed.rows });
  let key = 0;
  // Every wait is a tenth of the app's.
  const sessions = createSessions({ app: controls.app, storage, everyMs: 1000, newKey: () => `draft-${String(++key).padStart(6, "0")}`, clock: { now: Date.now, sleep: (ms) => nap(ms / 10) } });
  t.after(async () => { await sessions.suspend(); p.stdin.end(); setTimeout(() => p.kill(), 1500).unref(); });
  const open = async (chat: string) => { const s = await sessions.session(HUB, chat); await until("the chat", () => s.getSnapshot().link === "online"); return s; };
  const known = async (s: ChatSession) => { await until("where it runs", () => s.getSnapshot().place?.state === "known"); return s.getSnapshot().place as Extract<NonNullable<ReturnType<ChatSession["getSnapshot"]>["place"]>, { state: "known" }>; };
  /** The tap on Send, with what is on screen. */
  const tap = (s: ChatSession, o: { force?: boolean } = {}) => { const now = s.getSnapshot(); return s.send({ ...o, shown: now.mode.key, place: now.place?.state === "known" ? now.place.key : null }); };
  return { tell, sent, net, sessions, controls, pins, open, known, tap, kept, change: (what: string, x: Said = {}) => tell("change", { what, ...x }), ran: () => tell("ran") as Promise<{ cwd: string; branch: string; told: unknown }[]>, ways: () => sent.map((x) => x.path) };
}
const text = (s: ChatSession) => s.getSnapshot().draft.text, notice = (s: ChatSession) => s.getSnapshot().notice?.text ?? "", place = (s: ChatSession) => s.getSnapshot().place;
const refused = (s: ChatSession) => { const p = place(s); return p?.state === "refused" ? p.words : ""; };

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
    assert.deepEqual([at.where.machine.here, at.where.machine.id, at.where.branch, at.where.butler, at.where.folder.endsWith(`/work/${cwd}`)], [!there, there ? FAR : HUB, branch, !!m["butler"], true], what);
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
for (const what of ["sent out", "moved", "branch", "worktree gone", "deleted", "phone paired again", "phone lowered"]) for (const when of [undefined, "waiting", "last"]) REFUSED.push([what, false, when]);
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

test("P04 a desktop from before the routes: said before anything is typed, and nothing leaves. A new chat's first message, Add and Stop go on", { skip: OLD ? false : "this checkout's bridge has run_target" }, async (t) => {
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
  // Only the tree with #163 (2eb2980e) has `reply`. This is what it has to hold to there. README.md, "A reply to prose".
  const d = await desk(t), chat = await d.tell("chat"), s = await d.open(chat) as ChatSession & { reply?(key: string, text: string, how: object): Promise<boolean> };
  if (!s.reply) return t.skip("no `reply` in this tree");
  await d.known(s);
  assert.equal(await s.reply("an invented key", "Yes", { shown: s.getSnapshot().mode.key }), false); assert.deepEqual([d.ways(), text(s)], [[], ""], "refused without leaving its words in the box");
});
