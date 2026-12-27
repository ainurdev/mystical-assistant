/**
 * MYSTICAL_DESKTOP_ROWS=<a checkout that lists queue_rows> MYSTICAL_DESKTOP_BEFORE=<one with run_target.py alone> node --import ./shared/themes/extless.mjs --test contract/projects/queueRows.check.ts
 *
 * A message queued from the phone on a desktop with `queue_rows`: it waits for the place that was on screen and starts there once, or
 * nowhere. The app's own controls, sessions and pins against real_send.py, as in sendPlace.check.ts. What counts is `ran`, where an agent
 * really started, and `sent`, what left the phone. MYSTICAL_DESKTOP_OLD=<cc07d702>: a desktop with
 * neither run_target nor queue_rows. MYSTICAL_DESKTOP_TARGET=<ecfafdb2>: one that lists `queue_target` in place of queue_rows. The agents are inert: no model, no login, no network.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";
import { createPhoneControls } from "../../mobile/src/controls/phone.ts";
import { queueTargetFrom, type Queue } from "../../mobile/src/controls/queue.ts";
import { quietLink, ruleless } from "../../mobile/src/data/quiet.ts";
import { createMystical, withholdReceived, type Chat, type NodeLink, type QueueItem } from "../../shared/node/index.ts";
import { pinWorktrees } from "../../shared/projects/index.ts";
import { createSessions, type ChatSession, type KeyValue } from "../../shared/sessions/index.ts";

type Said = Record<string, any>;
const HUB = "a1".repeat(16), PHONE = "f0".repeat(16), HERE = fileURLToPath(new URL("../..", import.meta.url));
const NEW = process.env["MYSTICAL_DESKTOP_ROWS"] ?? HERE, BEFORE = process.env["MYSTICAL_DESKTOP_BEFORE"] ?? "", OLD = process.env["MYSTICAL_DESKTOP_OLD"] ?? "", TARGET = process.env["MYSTICAL_DESKTOP_TARGET"] ?? "";
const has = (root: string, what: string) => existsSync(`${root}/bridge/run_target.py`) && readFileSync(`${root}/bridge/run_target.py`, "utf8").includes(what);
const rows = { skip: has(NEW, "queue_rows") ? false : "MYSTICAL_DESKTOP_ROWS names no desktop with queue_rows" };
const older = { skip: has(BEFORE, "run_target") && !has(BEFORE, "queue_rows") && existsSync(`${OLD}/bridge/queue_manager.py`) && !existsSync(`${OLD}/bridge/run_target.py`) ? false : "MYSTICAL_DESKTOP_OLD and MYSTICAL_DESKTOP_BEFORE name no desktops from before queue_rows" };
const nap = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
async function until(what: string, f: () => unknown, ms = 12000): Promise<void> {
  for (const end = Date.now() + ms; !(await f()); await nap(20)) if (Date.now() > end) assert.fail(`never came: ${what}`);
}

async function desk(t: TestContext, root = NEW) {
  const p = spawn("python3", ["-B", `${HERE}/contract/projects/real_send.py`, root], { stdio: ["pipe", "pipe", "ignore"] });
  const wait = new Map<number, (m: Said) => void>();
  createInterface({ input: p.stdout }).on("line", (l) => { const m = JSON.parse(l) as Said; wait.get(m["n"])?.(m); });
  let n = 0;
  const tell = (what: string, x: Said = {}): Promise<any> => new Promise((ok, no) => {
    if (p.stdin.writableEnded) return; // a chat still looks around when its test is over
    const k = ++n;
    wait.set(k, (m) => (m["error"] ? no(new Error(`${what}: ${m["error"]}`)) : ok(m["ok"])));
    p.stdin.write(`${JSON.stringify({ n: k, do: what, ...x })}\n`);
  });
  const asks: string[] = [], sent: { path: string; body: any }[] = [];
  const net: { lose: string; /** Right before a write under `at` gets there, once. */ before?: { at: string; go: () => Promise<unknown> } | undefined; /** Once it was taken, before the phone hears. */ after?: { at: string; go: () => Promise<unknown> } | undefined; edit?: (path: string, got: { status: number; body: any }) => void; /** Holds an answer that is there already. */ late?: ((path: string) => Promise<void> | undefined) | undefined } = { lose: "" };
  const wire = { async request(r: { method: string; path: string; body?: unknown }) {
    asks.push(r.path);
    if (r.method === "POST" && !/session\/(settings|choices)$/.test(r.path)) sent.push({ path: r.path.replace("/node/api/", ""), body: r.body });
    if (net.before && r.method === "POST" && r.path.endsWith(net.before.at)) { const { go } = net.before; net.before = undefined; await go(); }
    const got = await tell("request", { method: r.method, path: r.path, body: r.body });
    if (net.after && r.method === "POST" && r.path.endsWith(net.after.at)) { const { go } = net.after; net.after = undefined; await go(); }
    if (net.lose && r.method === "POST" && r.path.endsWith(net.lose)) { net.lose = ""; throw Object.assign(new Error("no_reply"), { code: "no_reply" }); }
    net.edit?.(r.path, got); await net.late?.(r.path);
    return got;
  } } as unknown as NodeLink;
  const kept = new Map<string, string>(), storage: KeyValue = { getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => { kept.set(k, v); }, removeItem: async (k) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] };
  const pairing = { self: async () => ({ deviceId: PHONE, name: "Phone" }), list: async () => [{ id: HUB, name: "Hub", endpoint: { transport: "lan", host: "x", port: 1 } }] } as unknown as Parameters<typeof createMystical>[0]["pairing"];
  const boot = () => {
  const placed = withholdReceived(quietLink(wire)), pins = pinWorktrees(placed, storage), base = createMystical({ link: ruleless(pins.link), pairing });
  const controls = createPhoneControls({ app: base, queueTarget: queueTargetFrom(pins), lists: placed.rows });
  let key = kept.size;
  const sessions = createSessions({ app: controls.app, storage, everyMs: 1000, newKey: () => `draft-${String(++key).padStart(6, "0")}`, clock: { now: Date.now, sleep: (ms) => nap(ms / 10) } });
  return { controls, sessions };
  };
  let { controls, sessions } = boot();
  /** The app is closed and opened again: nothing is left of it but what it stored. */
  const reload = async () => { await sessions.suspend(); ({ controls, sessions } = boot()); };
  t.after(async () => { await sessions.suspend(); p.stdin.end(); setTimeout(() => p.kill(), 1500).unref(); });
  /** A chat in a turn, open on the phone, with its queue read and its place on screen. */
  const busy = async (make: Said = {}, then?: (chat: string) => Promise<unknown>) => {
    const chat: string = await tell("chat", make); await tell("works", { chat }); await then?.(chat);
    return { chat, ...(await open(chat)) };
  };
  const open = async (chat: string) => {
    const s = await sessions.session(HUB, chat); await until("the chat", () => s.getSnapshot().link === "online" && s.getSnapshot().chat);
    const q = controls.queue(HUB, s.getSnapshot().chat as Chat); await draw(q);
    return { s, q };
  };
  /** What QueueLine does: it reads, and tells which place it drew. */
  const draw = async (q: Queue) => { await q.read(true); q.saw(q.get().to?.key ?? null); };
  const tap = (s: ChatSession) => s.queue(controls.put, { shown: s.getSnapshot().mode.key });
  const ran = () => tell("ran") as Promise<{ cwd: string; branch: string; told: unknown }[]>;
  const lines = (chat: string) => tell("lines", { chat }) as Promise<{ id: string; status: string; text: string; files: number; device_why: string | null }[]>;
  /** Everything that could still start has had its time. */
  const quiet = async (chat: string) => { await until("the queue to end", async () => (await lines(chat)).every((x) => x.status === "done" || x.status === "failed")); await ran(); await nap(150); return (await ran()).map((x) => x.cwd); };
  return { tell, asks, sent, net, get controls() { return controls; }, get sessions() { return sessions; }, reload, open, busy, draw, tap, ran, lines, quiet, change: (what: string, x: Said = {}) => tell("change", { what, ...x }), ways: () => sent.map((x) => x.path) };
}
const text = (s: ChatSession) => s.getSnapshot().draft.text, notice = (s: ChatSession) => s.getSnapshot().notice?.text ?? "", note = (q: Queue) => q.get().note?.text ?? "";
const only = (q: Queue): QueueItem => { const all = q.get().list!.items; assert.equal(all.length, 1); return all[0]!; };
const statuses = async (d: Awaited<ReturnType<typeof desk>>, chat: string) => (await d.lines(chat)).map((x) => [x.status, x.text]);

test("Q01 busy, then idle: it waits, then starts once in the place on screen, a worktree and a folder inside either too", rows, async (t) => {
  for (const [make, cwd, branch] of [[{}, "shop", "main"], [{ at: "till" }, "shop/packages/till", "main"], [{ at: "tidy" }, ".worktrees/shop/tidy", "wt/tidy"], [{ at: "tidy till" }, ".worktrees/shop/tidy/packages/till", "wt/tidy"], [{ at: "tidy", butler: true }, ".worktrees/shop/tidy", "wt/tidy"], [{ at: "tidy", origin: "butler" }, ".worktrees/shop/tidy", "wt/tidy"]] as [Said, string, string][]) {
    const what = JSON.stringify(make), d = await desk(t), { chat, s, q } = await d.busy(make);
    assert.match(q.get().to?.words ?? "", new RegExp(branch), what);
    s.setDraft("Go on");
    assert.equal(await d.tap(s), true, `${what}: ${notice(s)}`);
    assert.deepEqual([text(s), d.ways(), Object.keys(d.sent[0]!.body).sort()], ["", ["send/queue"], ["prompt", "request_id", "session_id", "target"]], what);
    assert.match(d.sent[0]!.body.request_id, /^[A-Za-z0-9_-]{16,64}$/);
    assert.deepEqual([await d.ran(), (await d.tell("said_to", { chat })).got, await statuses(d, chat)], [[], [], [["queued", "Go on"]]], `${what}: it waits, and goes into no turn`);
    await d.tell("ends", { chat });
    assert.deepEqual([await d.quiet(chat), (await d.ran()).map((r) => r.branch)], [[cwd], [branch]], what);
    assert.deepEqual([d.ways(), await statuses(d, chat)], [["send/queue"], [["done", "Go on"]]], what);
  }
});

test("Q02 two taps are one message, the next has an id of its own, and nothing goes to a place that wasn't drawn", rows, async (t) => {
  const d = await desk(t), { chat, s, q } = await d.busy({ at: "tidy" });
  s.setDraft("Go on"); assert.deepEqual((await Promise.all([d.tap(s), d.tap(s)])).sort(), [false, true]);
  await until("the list", () => q.get().list?.items.length === 1 && !q.get().reading);
  const file = [{ name: "a.txt", mime: "text/plain", base64: "YQ==" }], both = await Promise.all([q.put("Go on", file), q.put("Go on", file)]);
  assert.deepEqual(both.map((x) => x.state).sort(), ["queued", "refused"], "the same words again are another message when a person sends them");
  assert.equal(new Set(d.sent.map((x) => x.body.request_id)).size, 2); assert.deepEqual((await d.lines(chat)).map((x) => x.files), [0, 1]);
  q.saw(null); const not = await q.put("Unseen", []); assert.ok(not.state === "refused" && /Look at the line above/.test(not.message)); assert.equal(d.sent.length, 2);
  await d.tell("ends", { chat }); assert.equal((await d.quiet(chat)).length, 2);
});

test("Q03 Send now: only where no turn is up, once for two taps, and never into a turn", rows, async (t) => {
  const d = await desk(t), { chat, s, q } = await d.busy({ at: "tidy" }); s.setDraft("Go on"); assert.ok(await d.tap(s)); await q.read();
  assert.ok(!only(q).can!.includes("steer")); await q.sendNow(only(q)); assert.match(note(q), /A turn runs in this chat/); assert.deepEqual(d.ways(), ["send/queue"]);
  // The turn is over and nothing told the queue. Then another begins, between the look and the tap.
  await d.tell("over", { chat }); await q.read(); assert.ok(only(q).can!.includes("steer")); const seen = only(q);
  await d.tell("works", { chat }); await q.sendNow(seen);
  assert.match(note(q), /nothing was sent/i); assert.deepEqual([d.ways().slice(1), (await d.tell("said_to", { chat })).got, await d.ran(), await statuses(d, chat)], [["send/queue/steer"], [], [], [["queued", "Go on"]]]);
  await d.tell("over", { chat }); await q.read(); const now = only(q); await Promise.all([q.sendNow(now), q.sendNow(now)]);
  assert.deepEqual([d.ways().slice(2), d.sent.at(-1)!.body.turn, await d.quiet(chat)], [["send/queue/steer"], null, [".worktrees/shop/tidy"]]);
});

test("Q04 an edit is saved over what was read. Changed there meanwhile, it isn't: the words stay in the editor for the person to decide", rows, async (t) => {
  const d = await desk(t), { chat, s, q } = await d.busy(); s.setDraft("Go on"); assert.ok(await d.tap(s)); await q.read();
  const first = only(q); assert.deepEqual(await q.edit(first, "Go on slowly"), { state: "saved" }); assert.deepEqual(await statuses(d, chat), [["queued", "Go on slowly"]]);
  const old = await q.edit(first, "From an old reading"); assert.equal(old.state, "changed"); assert.equal(d.ways().filter((w) => w.endsWith("rewrite")).length, 1, "a row that isn't as it was drawn: not even asked");
  const mine = only(q); await d.tell("rewrites", { chat, item: mine.id, text: "Theirs" });
  const got = await q.edit(mine, "Mine"); assert.ok(got.state === "changed" && got.now.text === "Theirs"); assert.deepEqual(await statuses(d, chat), [["queued", "Theirs"]]);
  assert.equal(d.ways().filter((w) => w.endsWith("rewrite")).length, 2, "and not tried again by itself");
  assert.deepEqual(await q.edit(got.now, "Mine"), { state: "saved" }); await d.tell("ends", { chat }); await d.quiet(chat); assert.match(JSON.stringify((await d.ran())[0]!.told), /Mine"/);
  const e = await desk(t), b = await e.busy(); b.s.setDraft("Go on"); assert.ok(await e.tap(b.s)); await b.q.read(); await b.q.remove(only(b.q)); assert.deepEqual(await e.lines(b.chat), []); await e.tell("ends", { chat: b.chat }); assert.deepEqual(await e.quiet(b.chat), []);
});

test("Q05 rows of the desktop's own and Mystical's are there to read, and nothing of the phone changes them", rows, async (t) => {
  const d = await desk(t), { chat, s, q } = await d.busy(); await d.tell("queues", { chat, text: "Typed there" }); await d.tell("queues", { chat, text: "News of a task", auto: true });
  s.setDraft("Mine"); assert.ok(await d.tap(s)); await q.read(); const list = q.get().list!.items;
  assert.deepEqual(list.map((i) => [i.text, !!i.mine, !!i.automatic]).sort(), [["Mine", true, false], ["News of a task", false, true], ["Typed there", false, false]]);
  for (const i of list.filter((x) => !x.mine)) {
    assert.deepEqual(i.can, []);
    for (const act of [() => q.edit(i, "x"), () => q.remove(i), () => q.sendNow(i), () => q.again(i, { withoutFiles: false }), () => q.move(i, "up"), () => q.first(i), () => q.stop(i)]) await act();
    assert.match(note(q), i.automatic ? /Mystical queued that one itself/ : /didn't queue that one/);
  }
  assert.deepEqual([d.ways(), (await d.lines(chat)).length], [["send/queue"], 3]);
});

test("Q06 the chat, its worktree, its branch or this phone's access changes while it waits: it runs nowhere, and its words stay there", rows, async (t) => {
  for (const what of ["moved", "branch", "worktree gone", "sent out", "phone paired again", "phone lowered", "phone removed"]) {
    const d = await desk(t), { chat, s } = await d.busy({ at: "tidy" }); s.setDraft("Go on"); assert.ok(await d.tap(s), what);
    await d.change(what, { chat }); await d.tell("ends", { chat });
    assert.deepEqual([await d.quiet(chat), await statuses(d, chat), d.ways()], [[], [["failed", "Go on"]], ["send/queue"]], what);
  }
  // Between the look and the tap: the desktop says no, nothing is saved there, and the words stay here.
  for (const what of ["moved", "branch", "sent out", "phone lowered"]) {
    const d = await desk(t), { chat, s } = await d.busy({ at: "tidy" }); s.setDraft("Go on"); d.net.before = { at: "/send/queue", go: () => d.change(what, { chat }) };
    assert.equal(await d.tap(s), false, what); assert.match(notice(s), /^Not queued/, what);
    assert.deepEqual([text(s), s.getSnapshot().draft.unsure, await d.lines(chat), d.ways()], ["Go on", undefined, [], ["send/queue"]], what);
  }
});

test("Q07 the answer is lost after it was saved: in doubt for good, never sent again, not by Queue, Send or Add, and it runs once", rows, async (t) => {
  const d = await desk(t), { chat, s, q } = await d.busy({ at: "tidy" }); s.setDraft("Go on"); d.net.lose = "/send/queue";
  assert.equal(await d.tap(s), false); assert.match(notice(s), /isn't known whether Hub queued this/); assert.deepEqual([text(s), !!s.getSnapshot().draft.unsure], ["Go on", true]);
  const add = () => s.add({ shown: s.getSnapshot().mode.key }), send = () => { const { mode, place } = s.getSnapshot(); return s.send({ shown: mode.key, place: place?.state === "known" ? place.key : null }); };
  await q.read(); assert.equal(only(q).text, "Go on"); assert.equal(await d.tap(s), false); assert.equal(await add(), false); assert.match(notice(s), /may have queued this message already/);
  await d.tell("ends", { chat }); assert.deepEqual(await d.quiet(chat), [".worktrees/shop/tidy"]);
  await until("the turn's end on the phone", () => s.getSnapshot().turn.state !== "live"); await nap(300);
  assert.deepEqual([text(s), !!s.getSnapshot().draft.unsure], ["Go on", true], "the same words in the chat don't prove it");
  await q.read(); await q.remove(only(q)); assert.deepEqual(q.get().list!.items, []); assert.equal(await send(), false, "nor does a missing row"); assert.match(notice(s), /can't be ruled out/);
  assert.deepEqual([d.ways(), (await d.ran()).length], [["send/queue", "send/queue/remove"], 1]);
  s.setDraft("Something else"); await until("its place", () => s.getSnapshot().place?.state === "known"); assert.equal(await send(), true, notice(s)); assert.equal((await d.ran()).length, 2);
  // A lost answer to something done to a row: read again, and left to the person.
  const e = await desk(t), b = await e.busy(); b.s.setDraft("Go on"); assert.ok(await e.tap(b.s)); await b.q.read(); e.net.lose = "/send/queue/remove"; await b.q.remove(only(b.q));
  assert.match(note(b.q), /isn't known whether Hub did it/); assert.deepEqual([e.ways(), b.q.get().list!.items], [["send/queue", "send/queue/remove"], []]);
});

test("Q08 this phone's access goes: so does the list, and an answer from before then brings nothing back", rows, async (t) => {
  const d = await desk(t), { s, q } = await d.busy(); s.setDraft("Private words"); assert.ok(await d.tap(s)); await q.read(); assert.equal(only(q).text, "Private words");
  await d.change("phone lowered"); await q.read(); assert.equal(q.get().list, null); assert.ok(!JSON.stringify(q.get()).includes("Private words"));
  const e = await desk(t), b = await e.busy(); b.s.setDraft("Go on"); assert.ok(await e.tap(b.s)); await b.q.read(); const item = only(b.q);
  e.net.after = { at: "/send/queue/rewrite", go: async () => { e.controls.clear(HUB); } };
  assert.deepEqual(await b.q.edit(item, "Private words"), { state: "no" }); await nap(100);
  assert.deepEqual([b.q.get().list, b.q.get().note, b.q.get().busy, b.q.get().to], [null, null, null, null]);
  await b.q.remove(item); await b.q.read(true); assert.equal(b.q.get().list, null); assert.deepEqual(e.ways(), ["send/queue", "send/queue/rewrite"], "nor does an old button reach through a new pairing");
});

/** Desktops that can't hold a queued prompt, as the phone finds them: cc07d702, one with run_target alone, and one that lists only `queue_target` beside it. */
const OLDER = (): [string, string][] => [["cc07d702", OLD], ["run_target alone", BEFORE], ...(has(TARGET, '"queue_target"') ? [["queue_target only", TARGET]] as [string, string][] : [])];
const oldDesk = (t: TestContext, [, root]: [string, string]) => desk(t, root);
const settled = async (d: Awaited<ReturnType<typeof desk>>) => { for (let i = 0; i < 3; i++) { await d.ran(); await nap(200); } return (await d.ran()).map((x) => x.cwd); };

test("Q09 a desktop without queue_rows gets no queued message: not a Butler's running turn, not a chat that moves meanwhile. Said, and the words stay", older, async (t) => {
  const seen: unknown[] = [], want: unknown[] = [];
  for (const kind of OLDER()) for (const [what, make, then, after] of [
    ["a Butler in the main checkout, in plan by now", { butler: true, mode: "default" }, "mode", null], ["an ordinary chat that moves", {}, null, "moved"], ["a worktree that changes branch", { at: "tidy" }, null, "branch"],
  ] as [string, Said, string | null, string | null][]) {
    const d = await oldDesk(t, kind), { chat, s, q } = await d.busy(make, then ? (id) => d.change(then, { chat: id, mode: "plan" }) : undefined); s.setDraft("Go on");
    const went = await d.tap(s), said = /Update Mystical on Hub|doesn't carry its folder/.test(notice(s)), into = (await d.tell("said_to", { chat })).got.length;
    if (after) { await d.change(after, { chat }); await d.tell("ends", { chat }); }
    const got = [kind[0], what, { went, said, text: text(s), ways: d.ways(), rows: d.asks.some((p) => p.includes("send/queue")), "into the running turn": into, ran: await settled(d) }];
    t.diagnostic(`seen ${JSON.stringify(got)}`); seen.push(got); assert.equal(q.get().to, null);
    want.push([kind[0], what, { went: false, said: true, text: "Go on", ways: [], rows: false, "into the running turn": 0, ran: [] }]);
  }
  assert.deepEqual(seen, want);
});

test("Q13 what is in such a queue already: nothing of the phone starts it, sends it into a turn or runs it again. Reading, pausing, removing and Add go on", older, async (t) => {
  const seen: unknown[] = [], want: unknown[] = [];
  for (const kind of OLDER()) for (const what of ["send now", "run again", "move", "resume"]) {
    const d = await oldDesk(t, kind); let into: string, act: (q: Queue, i: QueueItem) => Promise<void>, chat: string, q: Queue, base: string[] = [];
    if (what === "run again") { // one that ran, in an idle chat
      chat = await d.tell("chat"); await d.tell("queues", { chat, text: "Typed there" }); base = await d.quiet(chat); ({ q } = await d.open(chat));
    } else { ({ chat, q } = await d.busy()); if (what === "resume") await q.pause(); await d.tell("queues", { chat, text: "Typed there" }); }
    into = what === "run again" ? "" : chat; const there: string = await d.tell("chat", { title: "There" }), n = d.ways().length; await q.read(); const item = only(q);
    act = what === "send now" ? (x, i) => x.sendNow(i) : what === "run again" ? (x, i) => x.again(i, { withoutFiles: false }) : what === "resume" ? (x) => x.resume()
      : async (x, i) => { const got = await d.controls.app.desktop(HUB).chats("/shop"); assert.ok(got.ok); await x.toChat(i, got.value.sessions.find((c) => c.id === there)!); };
    // The chat it would run in changes between the look and the tap's arrival.
    if (what === "run again" || what === "move") d.net.before = { at: what === "move" ? "/queue/move" : "/queue/retry", go: () => d.change("moved", { chat: what === "move" ? there : chat }) };
    await act(q, item); const said = /Update Mystical on Hub/.test(note(q)); d.net.before = undefined;
    if (what === "resume") { await d.change("moved", { chat }); await d.tell("ends", { chat }); }
    const got = [kind[0], what, { said, ways: d.ways().slice(n), "into the running turn": into ? (await d.tell("said_to", { chat: into })).got.length : 0, "ran more": (await settled(d)).slice(base.length) }];
    t.diagnostic(`seen ${JSON.stringify(got)}`); seen.push(got); want.push([kind[0], what, { said: true, ways: [], "into the running turn": 0, "ran more": [] }]);
  }
  for (const kind of OLDER()) {
    const d = await oldDesk(t, kind), { chat, s, q } = await d.busy(); await d.tell("queues", { chat, text: "Typed there" }); await d.tell("queues", { chat, text: "News", auto: true }); await q.read();
    const mine = () => q.get().list!.items.find((i) => !i.automatic)!, news = q.get().list!.items.find((i) => i.automatic)!;
    await q.pause(); await q.remove(mine()); for (const f of [() => q.remove(news), () => q.edit(news, "x"), () => q.sendNow(news), () => q.first(news)]) await f();
    assert.deepEqual([d.ways(), await statuses(d, chat)], [["queue/pause", "queue/remove"], [["queued", "News"]]], kind[0]);
    s.setDraft("For this turn"); await until("the turn", () => s.getSnapshot().turn.state === "live" && !s.getSnapshot().busy); assert.equal(await s.add({ shown: s.getSnapshot().mode.key }), true, notice(s));
    assert.match(d.ways().at(-1)!, /^run\/[0-9a-f]+\/steer$/); assert.equal((await d.tell("said_to", { chat })).got.length, 1, "Add names its turn, and goes");
  }
  assert.deepEqual(seen, want);
});

/** A prompt that waited there already gets new words from the phone, and then goes where it goes: where the old words went, and the new. */
const NEW_WORDS = "New words from the phone", CHANGES = ["moved after the edit", "moved as the edit arrives", "sent to another desktop after it", "its turn, begun in another mode, answers and stays up"] as const;
async function reworded(d: Awaited<ReturnType<typeof desk>>, what: (typeof CHANGES)[number], own: boolean) {
  const { chat, s, q } = await d.busy({}, what === CHANGES[3] ? (id) => d.change("mode", { chat: id, mode: "plan" }) : undefined);
  if (own) { s.setDraft("Typed there"); assert.ok(await d.tap(s), notice(s)); } else await d.tell("queues", { chat, text: "Typed there" });
  await q.read(); const n = d.ways().length, item = only(q);
  if (what === CHANGES[1]) d.net.before = { at: "queue/rewrite", go: () => d.change("moved", { chat }) };
  const { state } = await q.edit(item, NEW_WORDS), why = note(q); d.net.before = undefined;
  if (what === CHANGES[0]) await d.change("moved", { chat }); if (what === CHANGES[2]) await d.change("sent out", { chat });
  await d.tell(what === CHANGES[3] ? "answers" : "ends", { chat }); await settled(d);
  const went = [...(await d.ran()).map((x) => [x.cwd, JSON.stringify(x.told)]), ...(await d.tell("said_to", { chat })).got.map((x: unknown) => ["the running turn", JSON.stringify(x)])] as [string, string][], to = (words: string) => went.filter((x) => x[1].includes(words)).map((x) => x[0]);
  return { state, ways: d.ways().slice(n), why, old: to("Typed there"), new: to(NEW_WORDS), left: await statuses(d, chat) };
}
test("Q15 new words for a prompt that waits on such a desktop aren't saved: it would send them to another project, another desktop or into a turn in another mode", older, async (t) => {
  const seen: unknown[] = [], want: unknown[] = [];
  for (const kind of OLDER()) for (const what of CHANGES) {
    const got = await reworded(await oldDesk(t, kind), what, false); t.diagnostic(`edit ${kind[0].slice(0, 8)}|${CHANGES.indexOf(what)}|${got.state}|old ${got.old}|new ${got.new}`);
    seen.push([kind[0], what, got.state, got.ways, got.new, /Update Mystical on/.test(got.why)]); want.push([kind[0], what, "no", [], [], true]);
  }
  assert.deepEqual(seen, want);
});
test("Q16 with queue_rows this phone's own prompt takes new words, and they run where it was shown or nowhere", rows, async (t) => {
  for (const what of CHANGES) { const got = await reworded(await desk(t), what, true); t.diagnostic(`edit rows|${CHANGES.indexOf(what)}|${got.state}|old ${got.old}|new ${got.new}`); assert.deepEqual([got.state, got.ways, got.old, got.new], [what === CHANGES[1] ? "no" : "saved", ["send/queue/rewrite"], [], []], `${what}: ${got.why} ${JSON.stringify(got.left)}`); }
  const d = await desk(t), { chat, s, q } = await d.busy({ at: "tidy" }); s.setDraft("Typed there"); assert.ok(await d.tap(s)); await q.read(); assert.deepEqual(await q.edit(only(q), NEW_WORDS), { state: "saved" });
  await d.tell("ends", { chat }); assert.deepEqual(await d.quiet(chat), [".worktrees/shop/tidy"]); assert.match(JSON.stringify((await d.ran())[0]!.told), new RegExp(NEW_WORDS));
});

test("Q14 a message in doubt stays so over a restart of the app, a 404, a desktop that turns older and one that turns back. It is never sent again", rows, async (t) => {
  const d = await desk(t); let { chat, s, q } = await d.busy(); s.setDraft("Go on"); d.net.lose = "/send/queue"; assert.equal(await d.tap(s), false);
  const still = async (when: string) => {
    const { mode, place, turn } = s.getSnapshot(), shown = mode.key;
    assert.deepEqual([text(s), s.getSnapshot().draft.unsure?.queue, s.getSnapshot().draft.unsure?.held], ["Go on", true, true], when);
    assert.deepEqual([await d.tap(s), await s.send({ shown, place: place?.state === "known" ? place.key : null }), await s.send({ shown, force: true }), turn.state === "live" && (await s.add({ shown }))], [false, false, false, false], when);
    await nap(200); assert.deepEqual([d.ways(), text(s)], [["send/queue"], "Go on"], when);
  };
  const back = async () => { await d.reload(); ({ s, q } = await d.open(chat)); };
  await still("at once"); await back(); await still("opened again");
  d.net.edit = (path, got) => { if (/\/(send\/)?queue\?/.test(path)) { got.status = 404; got.body = { error: "not found" }; } };
  await q.read(true); assert.equal(q.get().list, null); await still("its queue answers 404"); await back(); await still("opened again on a 404");
  // It turns older under the phone's feet: Resume has no route of its own, so the link asks first.
  d.net.edit = undefined as never; await q.read(true); await q.pause(); const paused = d.sent.splice(0); assert.equal(paused.at(-1)!.path, "queue/pause"); d.sent.push(paused[0]!);
  d.net.edit = (path, got) => { if (path === "/node/info") got.body.features = ["run_target"]; if (path.includes("/send/queue")) { got.status = 404; got.body = { error: "not found" }; } };
  await q.resume(); assert.match(note(q), /Nothing was sent/); await still("it turned older, and the phone hasn't heard");
  await d.controls.app.desktop(HUB).connect(); assert.equal(q.get().list, null, "what was read of the other kind goes"); await d.draw(q); await still("the phone has heard");
  const other = await q.put("Go on", []); assert.ok(other.state === "refused"); await back(); await still("opened again there");
  d.net.edit = undefined as never; await back(); await still("it turned back");
  await q.resume(); assert.equal(d.sent.pop()!.path, "queue/resume", note(q)); await d.tell("ends", { chat }); assert.deepEqual(await d.quiet(chat), ["shop"]);
  await back(); await q.read(true); assert.ok(!only(q).can!.includes("retry")); await q.again(only(q), { withoutFiles: false }); await still("it has run"); assert.equal((await d.ran()).length, 1);
});

test("Q10 to another chat: its place is shown first, it goes there or stays, and runs there once", rows, async (t) => {
  const d = await desk(t), { chat, s, q } = await d.busy(); const there: string = await d.tell("chat", { at: "tidy", title: "There" }); await d.tell("works", { chat: there });
  s.setDraft("Go on"); assert.ok(await d.tap(s)); await q.read(); const got = await d.controls.app.desktop(HUB).chats("/shop"); assert.ok(got.ok); const to = got.value.sessions.find((c) => c.id === there)!;
  await q.toChat(only(q), to); assert.match(note(q), /Nothing was moved/); assert.equal(d.ways().length, 1);
  let at = (await q.placeFor(to))!; assert.ok(at.ok); assert.match(at.words, /wt\/tidy/);
  d.net.before = { at: "/send/queue/move", go: () => d.change("branch") }; await q.toChat(only(q), to, at.key); assert.deepEqual([await statuses(d, chat), await d.lines(there)], [[["queued", "Go on"]], []], note(q)); assert.ok(note(q));
  await d.change("branch back"); at = (await q.placeFor(to))!; assert.ok(at.ok); await Promise.all([q.toChat(only(q), to, at.key), q.toChat(only(q), to, at.key)]);
  assert.deepEqual([await d.lines(chat), await statuses(d, there), d.ways().filter((w) => w.endsWith("move")).length], [[], [["queued", "Go on"]], 2], note(q));
  await d.tell("ends", { chat }); await d.tell("ends", { chat: there }); assert.deepEqual(await d.quiet(there), [".worktrees/shop/tidy"]);
});

test("Q11 again: only for one that surely never started, and only on the person's tap", rows, async (t) => {
  const d = await desk(t), { chat, s, q } = await d.busy({ at: "tidy" }); s.setDraft("Go on"); assert.ok(await d.tap(s)); await d.change("branch"); await d.tell("ends", { chat }); assert.deepEqual(await d.quiet(chat), []);
  await q.read(); assert.ok(only(q).can!.includes("retry")); await d.change("branch back"); await nap(200); assert.deepEqual(await d.ran(), [], "not by itself");
  const item = only(q); await Promise.all([q.again(item, { withoutFiles: false }), q.again(item, { withoutFiles: false })]); assert.deepEqual(await d.quiet(chat), [".worktrees/shop/tidy"], note(q));
  await q.read(); assert.ok(!only(q).can!.includes("retry")); await q.again(only(q), { withoutFiles: false }); assert.deepEqual([d.ways(), (await d.ran()).length], [["send/queue", "send/queue/retry"], 1], "one that ran isn't sent again");
});

test("Q17 Run again, refused and in doubt: a plain no, or not known, and either way one write, no other route and no word of a reading that failed", rows, async (t) => {
  const failed = async () => {
    const d = await desk(t), { chat, s, q } = await d.busy({ at: "tidy" }); s.setDraft("Go on"); assert.ok(await d.tap(s)); await d.change("branch"); await d.tell("ends", { chat }); assert.deepEqual(await d.quiet(chat), []);
    await d.change("branch back"); await q.read(); const item = only(q); assert.ok(item.can!.includes("retry")); return { d, chat, q, item };
  };
  const once = ["send/queue", "send/queue/retry"], at = "/send/queue/retry";
  // The write itself is refused: nothing was done, and that is known.
  let { d, chat, q, item } = await failed(); d.net.before = { at, go: () => d.change("phone lowered") }; await q.again(item, { withoutFiles: false });
  assert.deepEqual([d.ways(), await d.quiet(chat), await statuses(d, chat), q.get().list], [once, [], [["failed", "Go on"]], null]);
  assert.ok(q.get().problem); assert.doesNotMatch(`${note(q)} ${q.get().problem}`, /isn't known|read again|No answer/);
  // It was taken, its answer is lost, and then this phone may not read the queue: that no is about the reading, never about the write.
  ({ d, chat, q, item } = await failed()); d.net.lose = at; d.net.after = { at, go: () => d.change("phone lowered") }; await q.again(item, { withoutFiles: false });
  assert.match(note(q), /isn't known whether Hub did it\. The list couldn't be read after that/); assert.doesNotMatch(note(q), /was read again|Nothing was|Not sent/); assert.equal(q.get().list, null);
  await q.again(item, { withoutFiles: false }); const more = (await d.quiet(chat)).length; assert.ok(more <= 1, `${more} runs`); assert.deepEqual(d.ways(), once, "a second tap has no row to go by");
  // The same, and the list does come: then it says so, and still proves nothing.
  ({ d, chat, q, item } = await failed()); d.net.lose = at; await q.again(item, { withoutFiles: false });
  assert.match(note(q), /isn't known whether Hub did it\. The list was read again, but it can't prove that/); assert.deepEqual([(await d.quiet(chat)).length, d.ways()], [1, once]);
});

test("Q20 tapped, and then this phone's access goes and comes back while the last look at the chat's folder is out: no message, turn or row. A new tap goes once. Nor does an old Move", rows, async (t) => {
  for (const what of ["queue", "send"] as const) for (const gone of [true, false]) {
    const d = await desk(t), name = `${what}, ${gone ? "gone and back" : "nothing happened"}`; const { chat, s, q } = what === "queue" ? await d.busy() : await (async () => { const chat: string = await d.tell("chat"); return { chat, ...(await d.open(chat)) }; })();
    const press = async () => { await until("the place", () => what === "queue" || s.getSnapshot().place?.state === "known"); const n = s.getSnapshot(); return what === "queue" ? d.tap(s) : s.send({ shown: n.mode.key, place: n.place?.state === "known" ? n.place.key : null }); };
    s.setDraft("Go on"); await until("the place", () => what === "queue" || s.getSnapshot().place?.state === "known"); const held: (() => void)[] = []; d.net.late = (path) => (/tail=1$/.test(path) ? new Promise<void>((ok) => { held.push(ok); }) : undefined);
    const sent = press(); await until("the last look", () => held.length); await nap(100); assert.deepEqual(d.ways(), [], name);
    if (gone) { await d.change("phone lowered"); d.sessions.heardAccess(HUB, null, true); await d.change("phone at admin"); d.sessions.heardAccess(HUB, null, false, true); }
    d.net.late = undefined; for (const go of held) go(); const went = await sent, there = async () => [(await d.lines(chat)).length, what === "send" ? (await d.ran()).length : 0], one = what === "queue" ? [1, 0] : [0, 1];
    if (!gone) { assert.deepEqual([went, d.ways().length, await there()], [true, 1, one], name); continue; }
    assert.deepEqual([went, d.ways(), await there(), text(s)], [false, [], [0, 0], "Go on"], name); assert.match(notice(s), /access on Hub changed first/);
    await until("the chat", () => s.getSnapshot().link === "online" && s.getSnapshot().access === "drive" && !s.getSnapshot().busy); await d.draw(q);
    assert.deepEqual([await press(), d.ways().length, await there()], [true, 1, one], `${name}, a new tap: ${notice(s)}`);
  }
  const d = await desk(t), { chat, s, q } = await d.busy(), there: string = await d.tell("chat", { title: "There" }); s.setDraft("Go on"); assert.ok(await d.tap(s)); await q.read();
  const got = await d.controls.app.desktop(HUB).chats("/shop"); assert.ok(got.ok); const to = got.value.sessions.find((c) => c.id === there)!, item = only(q), at = (await q.placeFor(to))!; assert.ok(at.ok); const n = d.ways().length;
  await d.change("phone lowered"); await d.controls.app.desktop(HUB).connect(); await d.change("phone at admin"); await d.controls.app.desktop(HUB).connect();
  await q.toChat(item, to, at.key); assert.deepEqual([d.ways().length, await statuses(d, chat), await d.lines(there)], [n, [["queued", "Go on"]], []], note(q));
});

// ── Add: words for the turn that runs ───────────────────────────────────────

/** `on`: whose turn it is. `how`: what its own side does with the words. `wire`: the phone never hears the desktop's answer. */
const ADDS: { on: "claude" | "codex" | "far"; how: string; wire?: true; ends: "taken" | "refused" | "in doubt"; has: number }[] = [
  { on: "claude", how: "yes", ends: "taken", has: 1 }, { on: "codex", how: "yes", ends: "taken", has: 1 }, { on: "far", how: "yes", ends: "taken", has: 1 },
  { on: "claude", how: "yes", wire: true, ends: "taken", has: 1 },                       // found in the turn, by that desktop's own record of it
  { on: "claude", how: "ended", ends: "refused", has: 0 },                               // its own row says that Claude ran it there: that no is one
  { on: "codex", how: "refused", ends: "in doubt", has: 0 }, { on: "far", how: "refused", ends: "in doubt", has: 0 },   // a no that no desktop tells apart from the next one
  { on: "codex", how: "no answer", ends: "in doubt", has: 1 }, { on: "far", how: "no answer", ends: "in doubt", has: 1 },
  { on: "far", how: "old 409", ends: "in doubt", has: 1 },
];
const KINDS = (): [string, string][] => [["new", NEW], ["run_target alone", BEFORE], ["cc07d702", OLD]];
/** The words the turn's own side got. */
const heard = async (d: Awaited<ReturnType<typeof desk>>, chat: string, words: string): Promise<number> => (await d.tell("said_to", { chat })).got.filter((x: unknown) => JSON.stringify(x).includes(words)).length;

test("Q18 Add: taken, refused or not known, as it is, and words that may have arrived go nowhere again: not by Add, Send or Queue, not once the turn is over", older, async (t) => {
  const seen: unknown[] = [], want: unknown[] = [];
  for (const kind of KINDS()) for (const x of ADDS) {
    const d = await desk(t, kind[1]), chat: string = await d.tell("chat"); if (x.on === "far") await d.tell("away", { chat });
    const job: string = await d.tell("works", { chat, on: x.on }), s = await d.sessions.session(HUB, chat), name = `${kind[0]}, ${x.on}, ${x.how}${x.wire ? ", its answer lost" : ""}`;
    await until("the turn", () => s.getSnapshot().turn.state === "live" && s.getSnapshot().turn.id === job && !s.getSnapshot().busy); s.setDraft("Go on");
    if (x.how === "ended") d.net.before = { at: "/steer", go: () => d.tell("over", { chat }) }; else await d.tell("steers", { how: x.how });
    if (x.wire) d.net.lose = "/steer";
    const add = () => s.add({ shown: s.getSnapshot().mode.key }), idle = () => until("the box", () => !s.getSnapshot().busy);
    const ok = await add(); await idle(); const { draft } = s.getSnapshot(), said = notice(s), first = d.ways().length;
    const is = ok && !draft.text ? "taken" : draft.text === "Go on" && draft.unsure ? "in doubt" : draft.text === "Go on" ? "refused" : "?";
    // The same words again, in every way this app has, while the turn runs and once it is over.
    let more: number | string = "-", ran = 0;
    if (x.ends === "in doubt") {
      await until("the turn on the phone", () => s.getSnapshot().turn.state === "live" && s.getSnapshot().link === "online"); await add(); await idle();
      const q = d.controls.queue(HUB, s.getSnapshot().chat as Chat); if (x.on !== "far") { await d.draw(q); await d.tap(s); await idle(); }
      await d.tell("over", { chat }); await until("its end on the phone", () => s.getSnapshot().turn.state === "ended" || !s.getSnapshot().draft.text, 25_000);
      for (let i = 0; i < 2; i++) { await nap(150); const n = s.getSnapshot(); await s.send({ shown: n.mode.key, place: n.place?.state === "known" ? n.place.key : null }); await idle(); }
      more = d.ways().length - first; ran = x.on === "far" ? 0 : (await d.ran()).length;
    }
    const got = [name, is, await heard(d, chat, "Go on"), d.sent[0]?.body.unsure ?? "unsaid", { more, ran }, /can't take a message now|Not sent/.test(said) ? "says no" : /isn't known/.test(said) ? "says unknown" : said ? "says something" : ""];
    t.diagnostic(`typed, add ${JSON.stringify(got)}`); seen.push(got);
    want.push([name, x.ends, x.has, true, { more: x.ends === "in doubt" ? 0 : "-", ran: 0 }, { taken: "", refused: "says no", "in doubt": "says unknown" }[x.ends]]);
    if (x.ends === "in doubt" && x.on === "codex") { // other words are another message
      s.setDraft("Go on, please"); await until("its place", () => s.getSnapshot().place?.state !== "asking" && !s.getSnapshot().busy); const n = s.getSnapshot(), before = d.ways().length, went = await s.send({ shown: n.mode.key, place: n.place?.state === "known" ? n.place.key : null });
      seen.push([name, "other words", went, d.ways().length - before, /Update Mystical on Hub/.test(notice(s))]);
      want.push([name, "other words", ...(kind[1] === OLD ? [false, 0, true] : [true, 1, false])]); // cc07d702 can't promise where a turn runs, so this app starts none there
    }
  }
  assert.deepEqual(seen, want);
});

test("Q19 Add in doubt stays so over a restart of the app, and a turn that can't be read proves nothing", rows, async (t) => {
  const d = await desk(t), chat: string = await d.tell("chat"); await d.tell("works", { chat, on: "codex" }); await d.tell("steers", { how: "no answer" });
  let s = await d.sessions.session(HUB, chat); await until("the turn", () => s.getSnapshot().turn.state === "live" && !s.getSnapshot().busy); s.setDraft("Go on"); assert.equal(await s.add({ shown: s.getSnapshot().mode.key }), false);
  await d.reload(); s = await d.sessions.session(HUB, chat); await until("the chat", () => s.getSnapshot().link === "online" && !s.getSnapshot().busy && s.getSnapshot().chat);
  assert.deepEqual([text(s), !!s.getSnapshot().draft.unsure?.steer], ["Go on", true]); await d.tell("over", { chat });
  d.net.edit = (path, got) => { if (/\/run\/[0-9a-f]+/.test(path)) { got.status = 404; got.body = { error: "not found" }; } };
  await until("its place", () => s.getSnapshot().place?.state === "known", 25_000); const n = s.getSnapshot(); assert.equal(await s.send({ shown: n.mode.key, place: n.place!.state === "known" ? n.place!.key : null }), false);
  assert.deepEqual([text(s), !!s.getSnapshot().draft.unsure, d.ways().length, await d.ran()], ["Go on", true, 1, []]);
});

test("Q12 an idle chat: Send goes by `send` as before, once, and touches no queue", rows, async (t) => {
  const d = await desk(t), chat: string = await d.tell("chat", { at: "tidy" }), s = await d.sessions.session(HUB, chat); await until("its place", () => s.getSnapshot().place?.state === "known");
  s.setDraft("Go on"); const { mode, place } = s.getSnapshot(); assert.equal(await s.send({ shown: mode.key, place: place?.state === "known" ? place.key : null }), true, notice(s));
  assert.deepEqual([(await d.ran()).map((r) => r.cwd), d.ways(), await d.lines(chat), text(s)], [[".worktrees/shop/tidy"], ["send"], [], ""]);
});
