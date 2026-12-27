/** node --test shared/sessions/received.check.ts
 * A teammate's chat beside ordinary ones: what the last lock lets through, and what the chat engine makes of one. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockWorld, demoDesktops, IDS } from "../../contract/mock/index.ts";
import { addReceived, DEVICE_RUN, MARK, TEAM_CHAT } from "../../contract/mock/received.ts";
import { addSendTargets, placeOn } from "../../contract/projects/sendMock.ts";
import { createSessions, type KeyValue } from "./index.ts";
import { createMystical, readOnly, received, RECEIVED_REFUSAL, rights, withholdReceived, type NodeLink } from "../node/index.ts";
import { threadOf } from "../teamShares/index.ts";

const T0 = Date.UTC(2026, 11, 25, 9);
const breathe = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
const BOTH = [[TEAM_CHAT, "team"], [DEVICE_RUN, "device_run"]] as const;
function setup(guarded = true, bend: (path: string, body: any) => void = () => {}) {
  const specs = demoDesktops(), laptop = specs.find((d) => d.id === IDS.laptop)!;
  addReceived(specs.find((d) => d.id === IDS.studio)!);
  laptop.chats.push({ ...laptop.chats[0]!, chat: { ...laptop.chats[0]!.chat, id: TEAM_CHAT, title: "An ordinary one" } }); // the same id, and its own chat there
  const clock = { now: () => T0, sleep: () => new Promise<void>(() => {}) }, world = createMockWorld(specs, { clock, latencyMs: 0 }), data = new Map<string, string>();
  addSendTargets(world);
  world.pairNow(IDS.studio, { network: "lan", level: "admin", kind: "mine" });
  world.pairNow(IDS.laptop, { network: "tailscale", level: "admin", kind: "mine" });
  const bent: NodeLink = { async request(r) { const got = await world.link.request(r), body = JSON.parse(JSON.stringify(got.body)); bend(r.path, body); return { ...got, body }; } };
  const link = guarded ? withholdReceived(bent) : bent, app = createMystical({ link, pairing: world.pairing });
  const storage: KeyValue = { getItem: async (k) => data.get(k) ?? null, setItem: async (k, v) => void data.set(k, v), removeItem: async (k) => void data.delete(k), getAllKeys: async () => [...data.keys()] };
  let n = 0;
  const start = () => createSessions({ app, storage, clock, newKey: () => `draft-${String(++n).padStart(4, "0")}` });
  const writes = () => world.traffic.filter((r) => r.method === "POST" && !(r.path.endsWith("session/settings") && Object.keys(r.body as object).length === 1));
  /** Reads of a teammate's own page. */
  const pages = () => world.traffic.filter((r) => r.nodeId === IDS.studio && (r.path.includes(`sessions/${TEAM_CHAT}`) || r.path.includes(`sessions/${DEVICE_RUN}`) || r.path.includes("chat-search?")));
  return { world, app, link, data, start, writes, pages, studio: app.desktop(IDS.studio) };
}

test("both kinds are told by their origin at every level, and nothing that only looks like one", () => {
  const admin = rights({ level: "admin" });
  for (const o of ["team:a1", "team:", "team", "device-run:a1", "device-run"]) assert.equal(readOnly({ origin: o }, "me", admin), "received", o);
  assert.equal(readOnly({ origin: "mirror:x", mirror: { node: "x", origin: "team:a1" } }, "me", admin), "received");
  for (const o of ["dashboard", "node:other", "bridge", "vscode", "rivendell:a1", "teamwork:a1", "device:a1", "device-runner", null]) assert.equal(received(o), null, String(o));
  for (const o of ["dashboard", "node:me", "bridge"]) assert.equal(readOnly({ origin: o }, "me", admin), null, o);
});

for (const guarded of [true, false]) {
  test(`opened from a list or by its id alone, it is a closed page${guarded ? "" : ", also without the link's lock"}`, async () => {
    for (const listed of [true, false]) for (const [id, kind] of BOTH) {
      const k = setup(guarded), sessions = k.start();
      // A draft from before anybody knew.
      const early = await sessions.session(IDS.studio, id);
      if (!listed) early.setDraft("written too soon");
      await breathe();
      if (listed) {
        const l = await sessions.chats(IDS.studio);
        assert.ok(l.ok);
        const row = l.value.chats.find((c) => c.id === id)!;
        assert.deepEqual([row.readOnly, row.project], ["received", ""]);
        assert.equal(l.value.chats.find((c) => c.id === IDS.shortChat)!.readOnly, null);
      }
      const s = await sessions.session(IDS.studio, id), see = s.getSnapshot;
      await breathe();
      assert.deepEqual([see().access, see().received, see().rows, see().cards, see().draft.text, see().mode.key], ["received", kind, [], [], "", null]);
      s.setDraft("more");
      assert.equal(see().draft.text, "");
      assert.deepEqual([await s.send(), await s.send({ force: true }), await s.add(), await s.queue(async () => assert.fail("queued"))], [false, false, false, false]);
      await s.stop(); await s.loadOlder(); await s.recheck();
      assert.doesNotMatch(JSON.stringify(see()), new RegExp(`${MARK}|kiln timer`));
      assert.doesNotMatch(JSON.stringify([...k.data.values()]), /written too soon/);
      assert.equal(k.writes().length, 0);
      if (guarded) assert.deepEqual(k.pages(), [], "its page was never asked for");
    }
  });
}

test("the list and the page disagree: either word is enough", async () => {
  for (const which of ["list", "page"] as const) {
    const k = setup(true, (path, b) => {
      if (which === "list" ? /sessions\/7ea/.test(path) : /sessions(\?|$)/.test(path)) for (const c of [b.session, ...(b.sessions ?? [])]) if (c?.id === TEAM_CHAT) c.origin = "dashboard";
    });
    const s = await k.start().session(IDS.studio, TEAM_CHAT);
    await breathe();
    assert.equal(s.getSnapshot().access, "received", which);
    assert.doesNotMatch(JSON.stringify(s.getSnapshot()), new RegExp(MARK));
  }
});

test("the same id on another desktop is that desktop's own chat, and takes a message", async () => {
  const k = setup(), sessions = k.start();
  await sessions.chats(IDS.studio); await sessions.chats(IDS.laptop);
  const [a, b] = [await sessions.session(IDS.studio, TEAM_CHAT), await sessions.session(IDS.laptop, TEAM_CHAT)];
  await breathe();
  b.setDraft("go on");
  assert.deepEqual([a.getSnapshot().access, b.getSnapshot().access, a.getSnapshot().draft.text], ["received", "drive", ""]);
  assert.equal(await b.send({ place: placeOn(b), shown: b.getSnapshot().mode.key }), true);
  assert.deepEqual(k.writes().map((r) => r.nodeId), [IDS.laptop]);
  await sessions.suspend();
});

test("lowered while it is open: it stays closed, and opens no wider when the access comes back", async () => {
  const k = setup(), s = await k.start().session(IDS.studio, DEVICE_RUN);
  await breathe();
  for (const level of ["work", "run", "admin"] as const) {
    k.world.desktop(IDS.studio).setLevel(level);
    await s.open();
    assert.equal(s.getSnapshot().received, "device_run");
    assert.notEqual(s.getSnapshot().access, "drive");
    assert.deepEqual([s.getSnapshot().rows, await s.send(), s.getSnapshot().title], [[], false, "A teammate's run"]);
  }
  const l = await k.start().chats(IDS.studio);
  assert.ok(l.ok);
  const row = l.value.chats.find((c) => c.id === DEVICE_RUN)!; // its own title is what the teammate asked
  assert.deepEqual([row.title, row.project, "branch" in row], ["A teammate's device run", "", false]);
  k.world.desktop(IDS.studio).setLevel("work");
  const less = await k.start().chats(IDS.studio);
  assert.equal(less.ok && less.value.chats.find((c) => c.id === DEVICE_RUN)!.title, "A teammate's run", "what run it is, is for full access");
  assert.deepEqual(k.pages(), []);
  assert.equal(k.writes().length, 0);
});

test("under every client: no words of it from a page or a search, and no write to it, also for an id no list was asked about", async () => {
  const k = setup(), c = k.studio.controls;
  const page = await k.studio.chat(TEAM_CHAT);
  assert.ok(page.ok);
  assert.deepEqual([page.value.session.title, page.value.turns, page.value.events], ["Kiln door drawings", [], []]);
  const found = await setup().studio.controls.searchChats(MARK), ordinary = await setup().studio.controls.searchChats("reading list");
  assert.deepEqual(found, { ok: true, value: [] });
  assert.ok(ordinary.ok && ordinary.value.some((h) => h.chatId === IDS.shortChat));
  const chat = { id: DEVICE_RUN, project: "/" }, refused = { ok: false, problem: { kind: "invalid", message: RECEIVED_REFUSAL } };
  for (const got of [await c.searchChat({ ...chat, title: "" }, MARK), await c.queue(chat), await c.enqueue(chat, { text: "x" }), await c.settings(DEVICE_RUN), await c.chooseProfile(chat, null, { confirmed: true }),
    await k.studio.send({ chatId: DEVICE_RUN, project: "/", prompt: "x", key: "draft-0001" })]) assert.deepEqual(got, refused);
  assert.deepEqual([k.pages().length, k.world.traffic.filter((r) => r.method === "POST").length], [0, 0]);
  const job = k.world.desktop(IDS.studio).sendThere(DEVICE_RUN, `long ${MARK}`)!, busy = await k.studio.running();
  assert.ok(busy.ok);
  assert.deepEqual([busy.value.jobs, busy.value.status[DEVICE_RUN]?.label], [[], ""]);
  for (const got of [await k.studio.run(job), await k.studio.steer(job, "x"), await k.studio.stop(job)]) assert.deepEqual(got, refused);
  // What is done to a chat by its address: a name, the archive, a copy, a move.
  for (const sub of ["archive", "lifecycle", "retitle", "duplicate", "relocate", "move", "made-up"]) assert.deepEqual((await k.link.request({ nodeId: IDS.studio, method: "POST", path: `/node/api/sessions/${DEVICE_RUN}/${sub}`, body: {} })).body, { error: RECEIVED_REFUSAL }, sub);
  assert.equal(k.world.traffic.filter((r) => r.method === "POST").length, 0);
  assert.ok((await c.settings(IDS.shortChat)).ok);
  assert.ok((await k.studio.send({ chatId: IDS.shortChat, project: "/notes", prompt: "x", key: "draft-0002" })).ok);
});

test("whose chat it is can't be read: nothing leaves, nothing opens, and what was found there is left out", async () => {
  const silent = setup(true, (path) => { if (/sessions(\?|$)/.test(path)) throw Object.assign(new Error("gone"), { code: "no_reply" }); });
  // Not in the list, and this mock has no route for the brief.
  const unsaid = setup(true, (path, b) => { if (/sessions(\?|$)/.test(path)) b.sessions = b.sessions.filter((c: { id: string }) => c.id !== TEAM_CHAT); });
  for (const k of [silent, unsaid]) {
    const sent = await k.studio.send({ chatId: TEAM_CHAT, project: "/", prompt: "x", key: "draft-0001" }), page = await k.studio.chat(TEAM_CHAT);
    assert.deepEqual([sent.ok || sent.problem.kind, page.ok || page.problem.kind], ["unreachable", "unreachable"]);
    assert.deepEqual(await k.studio.controls.searchChats(MARK), { ok: true, value: [] });
    assert.deepEqual([k.writes(), k.pages()], [[], []]);
  }
});

// ── What a row says, and what it leaves open ─────────────────────────────────

const WORDS = "INVENTED-WORDS";
type Row = Record<string, unknown>;
const NEITHER = { device: null, team: null };
/** Two desktops of rows alone. `history`: as that route has them, without device, team and mirror. */
function rowsOnly(at: Record<string, { list?: Row[]; brief?: Row[]; history?: Row[] }>) {
  const asked: string[] = [], whole = (r: Row): Row => ({ title: `${WORDS} title`, project: `/${WORDS}`, branch: WORDS, cwd: `/${WORDS}`, updated: 1, archived: 0, ...r });
  const link = withholdReceived({ async request({ nodeId, path }) {
    asked.push(`${nodeId} ${path.replace("/node/api/", "")}`);
    const d = at[nodeId]!, sub = path.replace("/node/api/", "").split("?")[0]!, id = /[=/]([A-Za-z0-9]+)$/.exec(path)?.[1], all = [...(d.list ?? []), ...(d.brief ?? [])], one = all.find((r) => r.id === id);
    if (sub === "sessions") return { status: 200, body: { sessions: (d.list ?? []).map(whole) } };
    if (sub === "session/brief") return one ? { status: 200, body: { session: whole(one) } } : { status: 404, body: { error: "gone" } };
    if (sub === "history") return { status: 200, body: { sessions: (d.history ?? []).map(whole) } };
    if (sub === "chats-search") return { status: 200, body: { hits: [...all, ...(d.history ?? [])].map((r) => ({ session_id: r.id, title: WORDS, project: `/${WORDS}`, at: 1, snippet: WORDS, kind: "text", turn_id: "t", seq: 1 })) } };
    if (sub.startsWith("sessions/")) { const { mirror: _m, ...row } = one ?? {}; return { status: 200, body: { session: whole({ id: sub.slice(9), ...row }), turns: [{ prompt: WORDS }], events: [], next_cursor: 0, has_older: false } }; }
    return { status: 200, body: { ok: true } };
  } });
  const get = (nodeId: string, sub: string) => link.request({ nodeId, method: "GET", path: `/node/api/${sub}` }).then((r) => r.body as any), post = (nodeId: string, id: string) => link.request({ nodeId, method: "POST", path: "/node/api/run", body: { session_id: id } });
  return { link, asked, get, post };
}
/** What each origin is, on a whole row. */
const ORDINARY: Row[] = [{ origin: "dashboard" }, { origin: "vscode" }, { origin: "terminal" }, { origin: "node:x" }, { origin: "bridge", ...NEITHER }, { origin: null, ...NEITHER }, { origin: "mirror:m", mirror: { node: "m", origin: "vscode" } }];
const UNPLACED: Row[] = [{ origin: "new-kind:1", ...NEITHER }, { origin: "new-kind:1" }, { origin: "dashboard", device: { request: "r" }, team: null }, { origin: "dashboard", device: null, team: { by: "x" } }, { origin: "bridge", device: { request: "r" }, team: null }, { origin: "mirror:m", ...NEITHER, mirror: { node: "m", origin: null } }, { origin: "mirror:m", ...NEITHER, mirror: null }];

test("an editor's, a terminal's, an adopted and a Telegram chat stay ordinary; one that can't be placed stays closed until a row places it", async () => {
  for (const [rows, open] of [[ORDINARY, true], [UNPLACED, false]] as const) for (const [i, r] of rows.entries()) for (const loaded of [true, false]) {
    const k = rowsOnly({ a: { [i % 2 ? "list" : "brief"]: [{ id: "c1", ...NEITHER, ...r }] } }), what = `${JSON.stringify(r)} loaded: ${loaded}`;
    if (loaded) await k.get("a", "sessions");
    const page = await k.get("a", "sessions/c1"), sent = await k.post("a", "c1"), hits = (await k.get("a", "chats-search?q=x&limit=5")).hits;
    assert.equal(page.turns.length === 1, open, what);
    assert.equal(sent.status, open ? 200 : 400, what);
    assert.equal(k.asked.some((x) => x.includes("sessions/c1") || x.endsWith(" run")), open, what);
    assert.deepEqual(hits.map((h: any) => [h.snippet, h.title]), [open ? [WORDS, WORDS] : ["", "A chat this phone can't place"]], what);
    if (!open) assert.doesNotMatch(JSON.stringify([page, hits, await k.get("a", "sessions"), await k.get("a", "session/brief?session=c1")]), new RegExp(WORDS), what);
  }
  const later: Row = { id: "c1", origin: "new-kind:1", ...NEITHER }, k = rowsOnly({ a: { list: [later] } });
  assert.equal((await k.post("a", "c1")).status, 400);
  later.origin = "dashboard";
  await k.get("a", "sessions");
  assert.equal((await k.post("a", "c1")).status, 200, "its desktop places it now");
  later.origin = "device-run:x";
  await k.get("a", "sessions");
  later.origin = "dashboard";
  await k.get("a", "sessions");
  assert.equal((await k.post("a", "c1")).status, 400, "a teammate's once is a teammate's");
});

test("one id on two desktops: a run on one, an ordinary chat on the other, whichever was read first", async () => {
  for (const order of [["a", "b"], ["b", "a"]]) for (const loaded of [true, false]) {
    const k = rowsOnly({ a: { list: [{ id: "c1", ...NEITHER, origin: "device-run:x", device: { request: "r1", by: "Sam", outcome: null } }] }, b: { list: [{ id: "c1", ...NEITHER, origin: "dashboard" }] } });
    if (loaded) for (const n of order) await k.get(n, "sessions");
    assert.deepEqual([(await k.post(order[0]!, "c1")).status, (await k.post(order[1]!, "c1")).status], order[0] === "a" ? [400, 200] : [200, 400]);
    assert.equal((k.link.rows("a")[0]!.device as Row).request, "r1");
    assert.deepEqual(k.link.rows("b"), [{ id: "c1", origin: "dashboard", ...NEITHER }]);
    k.link.forget("a");
    assert.deepEqual([k.link.rows("a").length, k.link.rows("b").length], [0, 1]);
  }
});

test("a history's row alone doesn't prove an ordinary chat: each is asked about, and stays without a name while nobody says", async () => {
  const rows = [{ id: "adopted", origin: "bridge" }, { id: "telegram", origin: null }, { id: "hosted", origin: "device-run:x" }, { id: "unsaid", origin: "bridge" }, { id: "mine", origin: "dashboard" }];
  const k = rowsOnly({ a: { history: rows, brief: [{ id: "adopted", origin: "bridge", ...NEITHER }, { id: "telegram", origin: null, ...NEITHER }, { id: "unsaid", origin: "bridge" }] } });
  const got = (await k.get("a", "history?archived=1")).sessions as Row[], named = (id: string) => got.find((r) => r.id === id)!.title === `${WORDS} title`;
  assert.deepEqual(rows.map((r) => named(r.id)), [true, true, false, false, true]);
  assert.ok(!k.asked.some((x) => x.includes("brief") && /hosted|mine/.test(x)), "what says itself isn't asked about");
  assert.deepEqual([(await k.post("a", "unsaid")).status, (await k.post("a", "telegram")).status], [400, 200]);
});

test("a chat that can't be placed closes in the app too, and its draft is still there once it can", async () => {
  let origin: string | null = "new-kind:1";
  const k = setup(true, (_p, b) => { for (const c of [b?.session, ...(b?.sessions ?? [])]) if (c?.id === IDS.shortChat && origin) c.origin = origin; });
  k.data.clear();
  origin = null;
  const one = k.start(), s = await one.session(IDS.studio, IDS.shortChat);
  await breathe();
  s.setDraft("half a thought");
  await one.suspend();
  origin = "new-kind:1";
  const app = createMystical({ link: withholdReceived(k.link), pairing: k.world.pairing });
  const two = createSessions({ app, storage: { getItem: async (x) => k.data.get(x) ?? null, setItem: async (x, v) => void k.data.set(x, v), removeItem: async (x) => void k.data.delete(x), getAllKeys: async () => [...k.data.keys()] }, clock: { now: () => T0, sleep: () => new Promise<void>(() => {}) } });
  const l = await two.chats(IDS.studio), t = await two.session(IDS.studio, IDS.shortChat);
  await breathe();
  assert.ok(l.ok);
  const row = l.value.chats.find((c) => c.id === IDS.shortChat)!, see = t.getSnapshot();
  assert.deepEqual([row.title, row.project, row.readOnly], ["A chat this phone can't place", "", "received"]);
  assert.deepEqual([see.received, see.draft.text, see.rows, await t.send()], ["unplaced", "", [], false]);
  two.release(t);
  origin = null;
  const l2 = await two.chats(IDS.studio), u = await two.session(IDS.studio, IDS.shortChat);
  await breathe();
  assert.ok(l2.ok);
  assert.deepEqual([u.getSnapshot().received, u.getSnapshot().draft.text], [null, "half a thought"]);
});

test("which chats are jobs is forgotten for one desktop alone, and an answer asked for before then doesn't bring it back", async () => {
  const row = { id: "c1", origin: "terminal", device: null, team: null, job: { kind: "review" } }; let hold: Promise<void> | null = null;
  const link = withholdReceived({ async request() { await hold; return { status: 200, body: { sessions: [{ ...row }] } }; } }), ask = (nodeId: string) => link.request({ nodeId, method: "GET", path: "/node/api/sessions" });
  const kind = (n: string) => { const r = link.row(n, "c1"); return r && "job" in r ? (r.job as Row | null)?.kind : "unsaid"; };
  for (const [end, left] of [["unname", { id: "c1", origin: "terminal", device: null, team: null }], ["forget", null]] as const) {
    await ask("a"); await ask("b"); assert.deepEqual([kind("a"), kind("b")], ["review", "review"]);
    let free = () => {}; hold = new Promise((r) => { free = r; }); const late = ask("a"); await breathe();
    link[end]("a"); assert.deepEqual(link.row("a", "c1"), left); assert.equal(kind("b"), "review");
    free(); hold = null; await late; assert.equal(kind("a"), "unsaid", end);
    await ask("a"); assert.equal(kind("a"), "review", "asked again, it says so again");
  }
});

test("a row's name, its forgetting and what a share told are looked up in memory: nothing is asked for any of them", async () => {
  let asked = 0; const link = withholdReceived({ async request() { asked++; return { status: 200, body: { sessions: [{ id: "c1", origin: "dashboard", title: "SENTINEL", device: null, team: null, job: null }] } }; } });
  const list = async (n: string) => ((await link.request({ nodeId: n, method: "GET", path: "/node/api/sessions" })).body as { sessions: Row[] }).sessions[0]!;
  await list("a"); await list("b"); link.row("a", "c1"); link.continued("a", [{ chat: "c1", thread: "a".repeat(16) }, { chat: "c1", thread: "no thread" }]); assert.equal(asked, 2);
  // Where the thread began isn't known, and the title doesn't open like a prompt: it stays.
  assert.equal("name_here" in await list("a"), false); link.unname("a"); link.forget("b"); assert.equal(asked, 3);
});

test("times that are the same as a copy's name no job: they hold a title back, and the desktop's record of an id overrules them either way", async () => {
  const T = 1000.123456, none = { project: "/shop", device: null, team: null, updated: 9, archived: 0 };
  const JOB = { ...none, id: "job1", origin: "rivendell:x", title: "SENTINEL", created: 1, asked: 2, job: { kind: "review", title: "Lighthouse job" } }, PLAIN = { ...none, id: "plain", origin: "dashboard", title: "Holiday list", created: 900, asked: T, job: null };
  const DUP = { ...none, id: "dup", origin: "dashboard", title: "Holiday list (copy)", created: 2000, asked: T, job: null }, COPIED = "Chat with copied messages, name not shown (id …dup)";
  const came = async (of: string) => ({ ...none, id: "came", origin: "team:x", title: "SENTINEL", created: 3000, asked: T, job: null, team: { meta: { thread: await threadOf(of) }, from: { name: "Sam" } } });
  let rows: Row[] = []; const link = withholdReceived({ async request() { return { status: 200, body: { sessions: rows } }; } });
  const list = async (n = "a") => new Map(((await link.request({ nodeId: n, method: "GET", path: "/node/api/sessions" })).body as { sessions: Row[] }).sessions.map((r) => [r.id, r]));
  const name = async (id = "dup", n = "a") => { const r = (await list(n)).get(id)!; return [r.name_here ?? r.title, r.name_by ?? null]; };
  // A duplicate of a chat that has nothing to do with the job: no name of it, however often it is read. Its id, origin and title stay for what is done to it.
  rows = [JOB, PLAIN, DUP, await came("job1")]; for (let i = 0; i < 3; i++) assert.deepEqual(await name(), [COPIED, "times"]);
  const row = (await list()).get("dup")!; assert.deepEqual([row.id, row.origin, row.title, row.job, row.team], ["dup", "dashboard", "Holiday list (copy)", null, null]); assert.deepEqual(await name("plain"), ["Holiday list", null], "its own prompts");
  // The desktop's record: it goes on with an ordinary chat. That stands against the times from then on; on another desktop nobody said so.
  link.continued("a", [{ chat: "dup", thread: await threadOf("plain") }]); for (let i = 0; i < 2; i++) assert.deepEqual(await name(), ["Holiday list (copy)", null]); assert.deepEqual(await name("dup", "b"), [COPIED, "times"]);
  // It began a thread itself; it does go on with the job; and a later reading takes the place of that one.
  link.continued("a", [{ chat: "dup", thread: await threadOf("dup") }]); assert.deepEqual(await name(), ["Holiday list (copy)", null]);
  link.continued("a", [{ chat: "dup", thread: await threadOf("job1") }]); assert.deepEqual(await name(), ["Lighthouse job, continued (id …dup)", "share"]);
  link.continued("a", [{ chat: "dup", thread: await threadOf("job1") }, { chat: "dup", thread: await threadOf("plain") }]); assert.deepEqual(await name(), ["A chat you continued, name not shown (id …dup)", "share"], "two at once name neither");
  link.continued("a", [{ chat: "dup", thread: await threadOf("plain") }]); assert.deepEqual(await name(), ["Holiday list (copy)", null]);
  // Without that record the times count again, and nothing of them outlives what they were taken from.
  link.forget("a"); assert.deepEqual(await name(), [COPIED, "times"]); rows = [JOB, PLAIN, { ...DUP, created: 900 }, await came("job1")]; assert.deepEqual(await name(), ["Holiday list (copy)", null], "no older than its prompts after all");
  rows = [JOB, PLAIN, DUP, { ...await came("job1"), asked: T + 5 }]; assert.deepEqual(await name(), ["Holiday list (copy)", null], "the copy ends at another moment now");
  // What it was copied from is gone, and the one copy that is like it began nowhere known here.
  rows = [JOB, DUP, await came("gone")]; assert.deepEqual(await name(), ["Holiday list (copy)", null]); rows = [JOB, { ...DUP, title: "You are an experienced SENTINEL" }, await came("gone")]; assert.deepEqual(await name(), [COPIED, "times"]);
});
