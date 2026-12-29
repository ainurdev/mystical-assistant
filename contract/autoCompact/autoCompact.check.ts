/**
 * node --test contract/autoCompact/autoCompact.check.ts
 *
 * answers.json is the independent side: real_answers.py got it from the real handlers. The rest is behaviour on the mock,
 * through the app's own registry, by an id each (A01…) for the report.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createAutoCompact } from "../../mobile/src/autoCompact/autoCompact.ts";
import {
  AUTO_COMPACT_ROUTES, cares, choices, effectWords, limitWords, OFFERED, pendingWords, pointWords, problemWords, readPoint, savedWords, wirePoint, WHY,
  type CompactOpen, type CompactResult, type CompactReview, type CompactSeen, type Point,
} from "../../shared/autoCompact/index.ts";
import type { LinkRequest, NodeLink } from "../../shared/node/index.ts";
import { createDemoWorld, IDS, manualClock } from "../mock/index.ts";
import { addAutoCompact, COMPACT_CHATS, demoAutoCompact } from "./mock.ts";

interface Said { name: string; level: string; method: "GET" | "POST"; path: string; sent?: unknown; status: number; body: Record<string, any> }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };
const REAL = "a".repeat(32), CHAT = IDS.shortChat, YES = { confirmed: true } as const;

const val = <T>(r: CompactResult<T>): T => { assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.problem)); return r.value; };
const kind = (r: CompactResult<unknown>) => (r.ok ? "ok" : r.problem.kind);
const why = (r: CompactResult<unknown>) => (r.ok ? "" : r.problem.message);
const open = (r: CompactResult<CompactSeen>): CompactOpen => { const s = val(r); assert.equal(s.state, "open"); return s as CompactOpen; };

function demo(paired = ["studio", "laptop"] as ("studio" | "laptop" | "attic" | "tower")[]) {
  const world = createDemoWorld({ clock: manualClock(), latencyMs: 0, paired }), all = addAutoCompact(world);
  /** Runs once, right before a matching request leaves. */
  let hook: { match: (r: LinkRequest) => boolean; run: () => void | Promise<void> } | null = null;
  const link: NodeLink = { async request(r) { const h = hook; if (h?.match(r)) { hook = null; await h.run(); } return world.link.request(r); } };
  const holds = new Set<string>(), compact = createAutoCompact({ link, blocked: (n, c) => (holds.has(`${n}/${c}`) || holds.has(n) ? "held" : null) }), desk = world.desktop(IDS.studio), there = all.get(IDS.studio)!;
  return { holds, world, compact, desk, there, all, studio: compact.at(IDS.studio), on: (match: (r: LinkRequest) => boolean, run: () => void | Promise<void>) => { hook = { match, run }; },
    writes: () => world.traffic.filter((r) => r.method !== "GET"), chat: (id = CHAT) => desk["chats"].get(id)!.chat };
}
const isWrite = (r: LinkRequest) => r.method === "POST", isBrief = (r: LinkRequest) => r.path.includes("session/brief");

test("A01 the client reads and writes what the real desktop answers", async () => {
  const real = (row: string, write?: string) => {
    const asked: string[] = [], bodies: unknown[] = [];
    const link: NodeLink = { async request(r) {
      asked.push(`${r.method} ${r.path}`);
      if (r.path === "/node/info") return { status: 200, body: { id: REAL, name: "Real", level: "admin" } };
      if (r.method === "POST") { bodies.push(r.body); return said(write!); }
      return said(row);
    } };
    return { c: createAutoCompact({ link, blocked: () => null }).at(REAL), asked, bodies };
  };
  const id = (row: string) => said(row).body.session.id as string, chat = id("a new chat");
  for (const [row, point] of [["a new chat", null], ["the chat at 100000", 100_000], ["the chat at 150000", 150_000], ["the chat at 1000000", 1_000_000], ["the chat at auto", "auto"], ["the chat with nothing set", null]] as const) {
    const s = open(await real(row).c.see(chat));
    assert.deepEqual([s.point, s.tokens, s.login, s.project], [point, 131_000, 1, "/shop"], row);
  }
  for (const [to, write] of [[100_000, "set to 100000"], [150_000, "set to 150000"], [500_000, "set to 500000"], [1_000_000, "set to 1000000"], ["auto", "set to auto"]] as [Point, string][]) {
    const r = real("a new chat", write), review = val(await r.c.review(chat, to));
    assert.deepEqual(val(await r.c.confirm(review, YES)), { from: null, saved: to });
    assert.deepEqual(r.bodies, [said(write).sent], "the recorded body, once");
    for (const a of r.asked) assert.ok(a === "GET /node/info" || answers.some((x) => `${x.method} ${x.path}` === a), a);
  }
  const back = real("the chat at 150000", "taken away");
  assert.deepEqual(val(await back.c.confirm(val(await back.c.review(chat, null)), YES)), { from: 150_000, saved: null });
  assert.deepEqual(back.bodies, [{ autocompact: null }]);
  for (const [row, text] of [["a copy", WHY.copy], ["a teammate's chat", WHY.teammate], ["a chat that runs elsewhere", WHY.elsewhere], ["a chat on Codex", WHY.agent]] as const) {
    const r = real(row), s = val(await r.c.see(id(row)));
    assert.ok(s.state === "closed" && s.why === text, row);
    assert.equal(why(await r.c.review(id(row), "auto")), text);
    assert.ok(!r.asked.some((a) => a.startsWith("POST")), row);
    assert.equal(s.title === said(row).body.session.title, row !== "a teammate's chat", "a teammate's words aren't shown");
  }
  for (const row of ["this phone's chat", "a Butler", "a Butler's task"]) open(await real(row).c.see(id(row)));
  for (const r of AUTO_COMPACT_ROUTES) for (const a of answers.filter((x) => x.method === r.method && new RegExp(`^/node/api/${r.path.replace("*", "[^/]+")}$`).test(x.path.replace(/\?.*/, "")))) assert.equal(a.status === 403, a.level !== "admin", a.name);
});

test("A02 the mock answers as the real desktop does", async () => {
  const d = demo(), ask = (method: "GET" | "POST", path: string, body?: unknown) => d.world.link.request({ nodeId: IDS.studio, method, path: `/node/api/${path}`, ...(body ? { body } : {}) });
  const at = `sessions/${CHAT}/autocompact`;
  for (const a of answers.filter((x) => x.method === "POST" && x.level === "admin" && (x.path === said("taken away").path))) {
    const got = await ask("POST", at, a.sent);
    assert.deepEqual(got, { status: a.status, body: a.body }, a.name);
  }
  assert.equal(d.there.points.get(CHAT), "150000", "refused ones changed nothing");
  const row = (await ask("GET", `session/brief?session=${CHAT}`)).body as { session: object };
  for (const k of Object.keys(said("a new chat").body.session)) assert.ok(k in row.session, k);
  d.there.extra.set(CHAT, { agent: "codex" });
  assert.equal((await ask("POST", at, { autocompact: "auto" })).status, said("another agent's").status);
  d.there.extra.set(CHAT, { node: "9".repeat(32) });
  assert.equal((await ask("POST", at, { autocompact: "auto" })).status, said("one that runs elsewhere").status);
  assert.equal((await ask("POST", "sessions/nochat/autocompact", { autocompact: "auto" })).status, said("no such chat").status);
  d.desk.setLevel("work");
  assert.deepEqual(await ask("POST", at, { autocompact: "auto" }), { status: 403, body: said("at work").body });
});

test("A03 a review shows old and new, one yes sends one write, and nothing else of the chat moves", async () => {
  const d = demo();
  d.there.points.set(CHAT, "200000");
  const chat = JSON.stringify(d.chat()), r = val(await d.studio.review(CHAT, 150_000));
  assert.deepEqual([r.from, r.to, r.over, d.writes().length], [200_000, 150_000, false, 0], "a review sends nothing");
  assert.equal(kind(await d.studio.confirm(r, undefined as never)), "invalid");
  assert.equal(d.writes().length, 0);
  const both = await Promise.all([d.studio.confirm(r, YES), d.studio.confirm(r, YES)]);
  assert.deepEqual(both.map(kind).sort(), ["changed", "ok"], "a second tap finds nothing");
  assert.deepEqual(d.writes().map((w) => [w.path, w.body]), [[`/node/api/sessions/${CHAT}/autocompact`, { autocompact: "150000" }]]);
  assert.equal(open(await d.studio.see(CHAT)).point, 150_000);
  assert.equal(JSON.stringify(d.chat()), chat);
  assert.deepEqual([...d.there.points.keys()], [CHAT]);
  // Nothing else is ever asked: no turn, no prompt, no queue, no compaction.
  for (const q of d.world.traffic) assert.ok(["GET /node/info", `GET /node/api/session/brief?session=${CHAT}`, `POST /node/api/sessions/${CHAT}/autocompact`].includes(`${q.method} ${q.path}`), q.path);
  // Back to what it was, although no desktop offers that one, and to nothing at all.
  for (const to of [200_000, null, "auto"] as Point[]) { val(await d.studio.confirm(val(await d.studio.review(CHAT, to)), YES)); assert.equal(open(await d.studio.see(CHAT)).point, to); }
  assert.equal(why(await d.studio.review(CHAT, "auto")), WHY.same);
});

test("A04 what the app can't read is never shown as a point, and no odd point is asked for", async () => {
  const d = demo();
  for (const [x, p] of [[null, null], ["auto", "auto"], ["100000", 100_000], ["1000000", 1_000_000], ["99999", undefined], ["1000001", undefined], ["0150000", undefined], ["150k", undefined], [150_000, undefined], ["", undefined], [undefined, undefined]] as const) assert.equal(readPoint(x), p, String(x));
  for (const p of OFFERED) assert.equal(readPoint(wirePoint(p)), p);
  for (const autocompact of [undefined, "soon", 150_000, "50000"]) {
    d.there.extra.set(CHAT, { autocompact });
    assert.equal(kind(await d.studio.see(CHAT)), "unavailable", String(autocompact));
    assert.equal(kind(await d.studio.review(CHAT, "auto")), "unavailable");
  }
  d.there.extra.clear();
  for (const to of [99_999, 1_000_001, 150_000.5, NaN, "150k", undefined]) assert.equal(kind(await d.studio.review(CHAT, to as Point)), "invalid", String(to));
  assert.equal(kind(await d.studio.see("../x")), "invalid");
  // An unknown origin, or a row without what tells where it runs, is nobody's to change.
  for (const x of [{ origin: "somebody:new" }, { node: undefined, origin: undefined }, { agent: undefined }, { origin: "bridge", team: undefined }]) {
    d.there.extra.set(CHAT, x);
    const s = val(await d.studio.see(CHAT));
    assert.ok(s.state === "closed" && s.why === WHY.unplaced && s.title !== d.chat().title, JSON.stringify(x));
  }
  assert.equal(d.writes().length, 0);
});

test("A05 a yes to a chat that isn't as reviewed sends nothing", async () => {
  const cases: [string, (d: ReturnType<typeof demo>) => void, string][] = [
    ["another point", (d) => d.there.points.set(CHAT, "500000"), "changed"],
    ["another agent", (d) => d.there.extra.set(CHAT, { agent: "codex" }), "held"],
    ["another login", (d) => d.there.extra.set(CHAT, { account: "2" }), "changed"],
    ["the running turn went to another login", (d) => d.there.extra.set(CHAT, { slot: 2 }), "changed"],
    ["another rule at a limit", (d) => d.there.extra.set(CHAT, { fallback_policy: "auto" }), "changed"],
    ["a hold on the chat", (d) => void d.holds.add(`${IDS.studio}/${CHAT}`), "held"],
    ["a hold on the desktop", (d) => void d.holds.add(IDS.studio), "held"],
    ["another profile", (d) => d.there.extra.set(CHAT, { profile_id: "p_other" }), "changed"],
    ["another worktree", (d) => d.there.extra.set(CHAT, { cwd: "/home/you/work/shop-wt" }), "changed"],
    ["another title", (d) => d.there.extra.set(CHAT, { title: "Renamed" }), "changed"],
    ["runs elsewhere now", (d) => d.there.extra.set(CHAT, { node: "9".repeat(32) }), "held"],
    ["past the point now", (d) => d.there.extra.set(CHAT, { ctx_tokens: 150_000 }), "changed"],
    ["less access", (d) => d.desk.setLevel("work"), "access"],
    ["phone removed", (d) => d.desk.removeDevice(), "refused"],
    ["chat gone", (d) => void d.desk["chats"].delete(CHAT), "not_found"],
    ["route gone", (d) => void d.desk.lacks.add("session/brief"), "not_found"],
    ["offline", (d) => void d.world.down.add("lan"), "unreachable"],
    ["page or app left", (d) => d.studio.leave(), "changed"],
    ["unpaired here", (d) => d.compact.clear(IDS.studio), "not_paired"],
  ];
  for (const [name, change, want] of cases) for (const during of [false, true]) {
    const d = demo(), r = val(await d.studio.review(CHAT, 150_000));
    // Before the yes, and while its own look is on the way.
    if (during) d.on(isBrief, () => change(d)); else change(d);
    assert.equal(kind(await d.studio.confirm(r, YES)), want, `${name}${during ? ", during the look" : ""}`);
    assert.equal(d.writes().length, 0, name);
    assert.equal(d.studio.pending(CHAT), null, name);
  }
  // Growing without passing the point is an ordinary chat at work.
  const d = demo(), r = val(await d.studio.review(CHAT, 150_000));
  d.there.extra.set(CHAT, { ctx_tokens: 90_000 });
  assert.equal(kind(await d.studio.confirm(r, YES)), "ok");
});

test("A06 a lost answer is never sent again, and only a look settles it", async () => {
  for (const arrived of [true, false]) {
    const d = demo(), r = val(await d.studio.review(CHAT, 150_000));
    d.world.lose(arrived ? "reply" : "request", isWrite);
    assert.equal(kind(await d.studio.confirm(r, YES)), "uncertain");
    const sent = d.writes().length;
    assert.ok(sent <= 1);
    assert.deepEqual(d.studio.pending(CHAT), { from: null, to: 150_000, looked: false, waiting: false });
    assert.equal(why(await d.studio.review(CHAT, "auto")), WHY.pending);
    assert.equal(d.studio.release(CHAT), false, "not before a look");
    // The page was closed in between: the registry gives the same client.
    assert.equal(d.compact.at(IDS.studio).pending(CHAT)?.to, 150_000);
    assert.equal(open(await d.studio.see(CHAT)).point, arrived ? 150_000 : null);
    if (arrived) assert.equal(d.studio.pending(CHAT), null);
    else {
      assert.equal(d.studio.pending(CHAT)?.looked, true);
      assert.equal(kind(await d.studio.review(CHAT, 150_000)), "held");
      assert.equal(d.studio.release(CHAT), true);
      assert.equal(kind(await d.studio.review(CHAT, 150_000)), "ok");
    }
    assert.equal(d.writes().length, sent, "no second one by itself");
  }
  // Answers nobody can read, and one that names another point, count as lost too.
  for (const over of [{ ok: false }, { autocompact: "500000" }, { autocompact: undefined }]) {
    const d = demo(), r = val(await d.studio.review(CHAT, 150_000));
    d.there.over = over;
    assert.equal(kind(await d.studio.confirm(r, YES)), "uncertain", JSON.stringify(over));
  }
  // A clear no from the desktop is no doubt.
  const d = demo(), r = val(await d.studio.review(CHAT, 150_000));
  d.there.beforeWrite = () => d.there.extra.set(CHAT, { agent: "codex" });
  assert.equal(kind(await d.studio.confirm(r, YES)), "conflict");
  assert.deepEqual([d.studio.pending(CHAT), d.there.points.size], [null, 0]);
});

test("A07 leaving while it is sent keeps the doubt, and a look in between settles nothing", async () => {
  const d = demo(), r = val(await d.studio.review(CHAT, 150_000));
  let go = () => {};
  const held = new Promise<void>((x) => { go = x; }), left = new Promise<void>((x) => d.on(isWrite, () => { x(); return held; }));
  const saving = d.studio.confirm(r, YES);
  await left;
  d.studio.leave();
  assert.equal(d.studio.pending(CHAT)?.waiting, true);
  assert.equal(open(await d.studio.see(CHAT)).point, null);
  assert.deepEqual([d.studio.pending(CHAT)?.looked, d.studio.release(CHAT)], [false, false]);
  assert.equal(kind(await d.studio.review(CHAT, "auto")), "held");
  go();
  assert.equal(kind(await saving), "ok");
  assert.deepEqual([d.studio.pending(CHAT), d.writes().length], [null, 1]);
});

test("A08 the same chat id on two desktops stays two chats", async () => {
  const d = demo(), laptop = d.world.desktop(IDS.laptop), b = d.all.get(IDS.laptop)!;
  laptop.setLevel("admin");
  b.add(CHAT, "Another chat with that id");
  b.points.set(CHAT, "500000");
  const at = d.compact.at(IDS.laptop), r = val(await d.studio.review(CHAT, 150_000));
  assert.equal(kind(await at.confirm(r, YES)), "changed", "one desktop's review is no yes for another");
  assert.equal(open(await at.see(CHAT)).point, 500_000);
  assert.equal(kind(await d.studio.confirm(r, YES)), "ok");
  assert.equal(b.points.get(CHAT), "500000");
  assert.ok(d.writes().every((w) => w.nodeId === IDS.studio));
  d.world.impostors.add(IDS.laptop);
  assert.equal(kind(await at.see(CHAT)), "wrong_machine");
  laptop.setLevel("run");
  // A new pairing begins with nothing of the old one, and the old client stays shut.
  d.compact.clear(null);
  assert.notEqual(d.compact.at(IDS.studio), d.studio);
  assert.equal(kind(await d.studio.see(CHAT)), "not_paired");
});

test("A09 the words say what happens, and only what is known", async () => {
  const d = demo();
  d.there.extra.set(CHAT, { ctx_tokens: 131_000 });
  const at = async (to: Point): Promise<CompactReview> => val(await d.studio.review(CHAT, to));
  assert.match(cares(await at(100_000))[0]!, /131,000 tokens.*may compact it as early as its next turn/);
  for (const to of [150_000, "auto"] as Point[]) assert.deepEqual(cares(await at(to)), []);
  assert.match(effectWords(500_000, 150_000), /^Earlier/);
  assert.match(effectWords(150_000, 500_000), /^Later/);
  for (const [a, b] of [[null, 150_000], [150_000, "auto"], [null, "auto"]] as const) assert.match(effectWords(a, b), /can't say/);
  assert.notEqual(pointWords(null), pointWords("auto"));
  assert.deepEqual(choices(200_000, 150_000), [null, "auto", 100_000, 150_000, 200_000, 500_000, 1_000_000]);
  assert.match(savedWords(150_000, 500_000), /changed again/);
  assert.match(pendingWords({ to: null, looked: true, waiting: false }, "Studio"), /could still arrive/);
  assert.match(problemWords({ kind: "uncertain", message: "" }, "Studio"), /isn't sent again/);
});

test("A10 the demo for the emulator has its four cases", async () => {
  const world = createDemoWorld({ clock: manualClock(), latencyMs: 0, paired: ["studio"] });
  demoAutoCompact(world);
  const c = createAutoCompact({ link: world.link, blocked: () => null }).at(IDS.studio), full = open(await c.see(COMPACT_CHATS.full));
  assert.deepEqual([full.point, full.tokens, full.login, full.turnLogin, full.atLimit], [200_000, 131_000, 2, null, "auto"]);
  assert.equal(open(await c.see(CHAT)).point, null);
  for (const [id, text] of [[COMPACT_CHATS.away, WHY.elsewhere], [COMPACT_CHATS.codex, WHY.agent]] as const) { const s = val(await c.see(id)); assert.ok(s.state === "closed" && s.why === text); }
});

test("A11 the desktop's context window is no point, and logins and holds are told apart", async () => {
  const seen = async (row: string) => { const link: NodeLink = { request: async (r) => (r.path === "/node/info" ? { status: 200, body: { id: REAL, name: "Real", level: "admin" } } : said(row)) }; return open(await createAutoCompact({ link, blocked: () => null }).at(REAL).see(said(row).body.session.id)); };
  // The recorded rows: the number moves under the first two kinds only, and the page shows no number for them.
  for (const [row, window, point] of [["a new chat", 1_000_000, null], ["nothing set, another context window", 640_000, null], ["auto, another context window", 640_000, "auto"], ["150000, another context window", 150_000, 150_000]] as const) {
    assert.equal(said(row).body.session.ctx_window, window, row);
    const s = await seen(row);
    assert.deepEqual([s.point, JSON.stringify(s).includes("640000")], [point, false], row);
  }
  const d = demo();
  for (const [x, login, turn, at] of [[{}, 1, null, null], [{ account: "3", slot: 3 }, 3, null, null], [{ account: "3", slot: 2, fallback_policy: "auto" }, 3, 2, "auto"], [{ account: "x", slot: null, fallback_policy: "new" }, null, null, null]] as const) {
    d.there.extra.set(CHAT, x);
    const s = open(await d.studio.see(CHAT));
    assert.deepEqual([s.login, s.turnLogin, s.atLimit], [login, turn, at]);
  }
  assert.match(limitWords(null), /doesn't read/);
  d.there.extra.clear();
  // A hold stops a new review before anything is asked, looking stays possible, and one that begins after the write left changes nothing.
  d.holds.add(`${IDS.studio}/${CHAT}`);
  const before = d.world.traffic.length;
  assert.equal(why(await d.studio.review(CHAT, 150_000)), WHY.hold);
  assert.equal(d.world.traffic.length, before);
  open(await d.studio.see(CHAT));
  d.holds.clear();
  const r = val(await d.studio.review(CHAT, 150_000));
  d.on(isWrite, () => void d.holds.add(IDS.studio));
  assert.equal(kind(await d.studio.confirm(r, YES)), "ok");
});
