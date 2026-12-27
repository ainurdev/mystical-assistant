/**
 * MYSTICAL_DESKTOP_ROWS=<a checkout that lists queue_rows> MYSTICAL_DESKTOP_BEFORE=<one with run_target.py alone> node --import ./shared/themes/extless.mjs --test contract/projects/queueRows.check.ts
 *
 * A message queued from the phone on a desktop with `queue_rows`: it waits for the place that was on screen and starts there once, or
 * nowhere. The app's own controls, sessions and pins against real_send.py, as in sendPlace.check.ts. What counts is `ran`, where an agent
 * really started, and `sent`, what left the phone. The agents are inert: no model, no login, no network.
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
const NEW = process.env["MYSTICAL_DESKTOP_ROWS"] ?? HERE, BEFORE = process.env["MYSTICAL_DESKTOP_BEFORE"] ?? "";
const has = (root: string, what: string) => existsSync(`${root}/bridge/run_target.py`) && readFileSync(`${root}/bridge/run_target.py`, "utf8").includes(what);
const rows = { skip: has(NEW, "queue_rows") ? false : "MYSTICAL_DESKTOP_ROWS names no desktop with queue_rows" };
const older = { skip: has(BEFORE, "run_target") && !has(BEFORE, "queue_rows") ? false : "MYSTICAL_DESKTOP_BEFORE names no desktop from before queue_rows" };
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
  const net: { lose: string; /** Right before a write under `at` gets there, once. */ before?: { at: string; go: () => Promise<unknown> } | undefined; /** Once it was taken, before the phone hears. */ after?: { at: string; go: () => Promise<unknown> } | undefined; edit?: (path: string, got: { status: number; body: any }) => void } = { lose: "" };
  const wire = { async request(r: { method: string; path: string; body?: unknown }) {
    asks.push(r.path);
    if (r.method === "POST" && !/session\/(settings|choices)$/.test(r.path)) sent.push({ path: r.path.replace("/node/api/", ""), body: r.body });
    if (net.before && r.method === "POST" && r.path.endsWith(net.before.at)) { const { go } = net.before; net.before = undefined; await go(); }
    const got = await tell("request", { method: r.method, path: r.path, body: r.body });
    if (net.after && r.method === "POST" && r.path.endsWith(net.after.at)) { const { go } = net.after; net.after = undefined; await go(); }
    if (net.lose && r.method === "POST" && r.path.endsWith(net.lose)) { net.lose = ""; throw Object.assign(new Error("no_reply"), { code: "no_reply" }); }
    net.edit?.(r.path, got);
    return got;
  } } as unknown as NodeLink;
  const kept = new Map<string, string>(), storage: KeyValue = { getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => { kept.set(k, v); }, removeItem: async (k) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] };
  const pairing = { self: async () => ({ deviceId: PHONE, name: "Phone" }), list: async () => [{ id: HUB, name: "Hub", endpoint: { transport: "lan", host: "x", port: 1 } }] } as unknown as Parameters<typeof createMystical>[0]["pairing"];
  const placed = withholdReceived(quietLink(wire)), pins = pinWorktrees(placed, storage), base = createMystical({ link: ruleless(pins.link), pairing });
  const controls = createPhoneControls({ app: base, queueTarget: queueTargetFrom(pins), lists: placed.rows });
  let key = 0;
  const sessions = createSessions({ app: controls.app, storage, everyMs: 1000, newKey: () => `draft-${String(++key).padStart(6, "0")}`, clock: { now: Date.now, sleep: (ms) => nap(ms / 10) } });
  t.after(async () => { await sessions.suspend(); p.stdin.end(); setTimeout(() => p.kill(), 1500).unref(); });
  /** A chat in a turn, open on the phone, with its queue read and its place on screen. */
  const busy = async (make: Said = {}) => {
    const chat: string = await tell("chat", make); await tell("works", { chat });
    const s = await sessions.session(HUB, chat); await until("the chat", () => s.getSnapshot().link === "online" && s.getSnapshot().chat);
    const q = controls.queue(HUB, s.getSnapshot().chat as Chat); await draw(q);
    return { chat, s, q };
  };
  /** What QueueLine does: it reads, and tells which place it drew. */
  const draw = async (q: Queue) => { await q.read(true); q.saw(q.get().to?.key ?? null); };
  const tap = (s: ChatSession) => s.queue(controls.put, { shown: s.getSnapshot().mode.key });
  const ran = () => tell("ran") as Promise<{ cwd: string; branch: string; told: unknown }[]>;
  const lines = (chat: string) => tell("lines", { chat }) as Promise<{ id: string; status: string; text: string; files: number; device_why: string | null }[]>;
  /** Everything that could still start has had its time. */
  const quiet = async (chat: string) => { await until("the queue to end", async () => (await lines(chat)).every((x) => x.status === "done" || x.status === "failed")); await ran(); await nap(150); return (await ran()).map((x) => x.cwd); };
  return { tell, asks, sent, net, controls, sessions, busy, draw, tap, ran, lines, quiet, change: (what: string, x: Said = {}) => tell("change", { what, ...x }), ways: () => sent.map((x) => x.path) };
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

test("Q09 a desktop without queue_rows, `queue_target` listed or not: never asked for one. Its own queue stays as it was, and a worktree has none", older, async (t) => {
  for (const [root, list] of [[BEFORE, null], ...(rows.skip ? [] : [[NEW, ["run_target", "queue_target"]]])] as [string, string[] | null][]) for (const at of ["shop", "tidy"]) {
    const d = await desk(t, root), what = `${list ?? "older"} ${at}`; if (list) d.net.edit = (path, got) => { if (path === "/node/info") got.body.features = list; };
    const { chat, s, q } = await d.busy({ at }); s.setDraft("Go on"); assert.equal(q.get().to, null);
    assert.equal(await d.tap(s), at === "shop", `${what}: ${notice(s)}`); assert.deepEqual(d.ways(), at === "shop" ? ["queue/enqueue"] : [], what);
    assert.equal(d.asks.some((p) => p.includes("send/queue")), false, what); assert.equal((await d.lines(chat)).length, at === "shop" ? 1 : 0, what);
  }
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

test("Q12 an idle chat: Send goes by `send` as before, once, and touches no queue", rows, async (t) => {
  const d = await desk(t), chat: string = await d.tell("chat", { at: "tidy" }), s = await d.sessions.session(HUB, chat); await until("its place", () => s.getSnapshot().place?.state === "known");
  s.setDraft("Go on"); const { mode, place } = s.getSnapshot(); assert.equal(await s.send({ shown: mode.key, place: place?.state === "known" ? place.key : null }), true, notice(s));
  assert.deepEqual([(await d.ran()).map((r) => r.cwd), d.ways(), await d.lines(chat), text(s)], [[".worktrees/shop/tidy"], ["send"], [], ""]);
});
