/** node --test shared/sessions/received.check.ts
 * A teammate's chat beside ordinary ones: what the last lock lets through, and what the chat engine makes of one. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockWorld, demoDesktops, IDS } from "../../contract/mock/index.ts";
import { addReceived, DEVICE_RUN, MARK, TEAM_CHAT } from "../../contract/mock/received.ts";
import { createSessions, type KeyValue } from "./index.ts";
import { createMystical, readOnly, received, RECEIVED_REFUSAL, rights, withholdReceived, type NodeLink } from "../node/index.ts";

const T0 = Date.UTC(2026, 11, 25, 9);
const breathe = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
const BOTH = [[TEAM_CHAT, "team"], [DEVICE_RUN, "device_run"]] as const;
function setup(guarded = true, bend: (path: string, body: any) => void = () => {}) {
  const specs = demoDesktops(), laptop = specs.find((d) => d.id === IDS.laptop)!;
  addReceived(specs.find((d) => d.id === IDS.studio)!);
  laptop.chats.push({ ...laptop.chats[0]!, chat: { ...laptop.chats[0]!.chat, id: TEAM_CHAT, title: "An ordinary one" } }); // the same id, and its own chat there
  const clock = { now: () => T0, sleep: () => new Promise<void>(() => {}) }, world = createMockWorld(specs, { clock, latencyMs: 0 }), data = new Map<string, string>();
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
  assert.equal(await b.send({ shown: b.getSnapshot().mode.key }), true);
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
  assert.deepEqual([row.title, row.project, "branch" in row], ["A teammate's run", "", false]);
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
