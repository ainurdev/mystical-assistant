/**
 * node --test contract/providers/providers.check.ts
 *
 * answers.json is the independent side: contract/providers/real_answers.py got it from the real
 * handlers. The client is played against it and the mock is held to it. The rest is behaviour,
 * by an id each (P01…) for the report.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import type { LinkRequest, NodeLink } from "../../shared/node/index.ts";
import * as p from "../../shared/providers/index.ts";
import { createDemoWorld, IDS, manualClock } from "../mock/index.ts";
import { addProviders, createProvidersDemo } from "./mock.ts";

interface Said { name: string; level: string; method: string; path: string; sent?: unknown; status: number; body: Record<string, unknown>; went_out: number }
interface Kept {
  answers: Said[]; tells: Record<string, Record<string, boolean>>; switching_is_unseen: boolean;
  agents: Record<string, Record<string, boolean>>; rests_on: Record<string, unknown>; a_swapped_account_looks_the_same: Record<string, boolean>;
  first_read: Record<string, unknown>;
}
const kept = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as Kept;
const said = (name: string): Said => { const a = kept.answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };
const val = <T>(r: p.ProvidersResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: p.ProvidersResult<unknown>) => (r.ok ? "ok" : r.problem.kind);
const A = "a".repeat(32), YES = { confirmed: true, account: true } as const, READ = "GET /node/api/council/settings";

/** A desktop that answers with what the real one said: each read in turn, the last one for good. */
function played(reads: string[], write = "off", rename = true) {
  const sent: LinkRequest[] = [], queue = [...reads];
  const link: NodeLink = { async request(r) {
    sent.push(r);
    if (r.path === "/node/info") return { status: 200, body: { id: A, name: "Real", level: "admin" } };
    const a = r.method === "POST" ? said(write) : said(queue.length > 1 ? queue.shift()! : queue[0]!);
    // The recorded logins 2 and 3 have one name, and such a pair has no switch here (P22). So one is given another.
    const body = a.body as { accounts?: { key: string }[] };
    return { status: a.status, body: rename && body.accounts ? { ...body, accounts: body.accounts.map((x) => (x.key === "claude:3" ? { ...x, label: "spare" } : x)) } : body };
  } };
  const c = p.createProvidersClient(link, A);
  c.allow(true);
  return { c, sent };
}
function demo() {
  const clock = manualClock(), { world, providers } = createProvidersDemo({ clock, latencyMs: 0, paired: ["studio", "laptop", "attic", "tower"] });
  world.desktop(IDS.laptop).setLevel("admin");      // the sample pairing has "work" there
  const book = p.createProvidersBook(world.link, clock.now), id = IDS.studio;
  for (const x of [id, IDS.laptop, IDS.tower, IDS.attic]) book.allow(x);
  const posts = () => world.traffic.filter((r) => r.method === "POST").length;
  const plan = async (slot: number, on: boolean, of: string = id) => val(await book.prepare(of, { slot, on }));
  return { clock, world, book, id, posts, plan, studio: providers.get(id)!, laptop: providers.get(IDS.laptop)! };
}
const state = (b: p.Board | null, key: string) => b?.accounts.find((a) => a.key === key)?.state;
/** Lets every answer that needs no clock arrive. */
const settle = () => new Promise<void>((r) => { setImmediate(r); });

// ── Against the desktop's own answers ────────────────────────────────────────

test("P01 the client reads what the real desktop answers", async () => {
  const b = val(await played(["council/settings at admin"], "off", false).c.open());
  assert.deepEqual(b.accounts.map((a) => [a.key, a.slot, a.label, a.state, a.back, a.apiKey, a.reviewer]), [
    ["claude:1", 1, "sam", "ready", null, false, true], ["claude:2", 2, "work", "ready", null, false, false],
    ["claude:3", 3, "work", "spent", "Fri 14:30", false, false], ["claude:4", 4, "old", "signed_out", null, false, false],
    ["codex:", null, null, "ready", null, false, false], ["codex:a_key", null, "build key", "ready", null, true, true], ["codex:a_home", null, "second", "signed_out", null, false, false],
    ["opencode:", null, null, "signed_out", null, false, false], ["gemini:a_gem", null, "trial key", "missing", null, false, false],
  ]);
  // Two emails that start the same are told apart by their number.
  assert.deepEqual(b.accounts.slice(1, 3).map(p.accountName), ["work (login 2)", "work (login 3)"]);
});

test("P02 off and on are the real routes', and are read back", async () => {
  const off = played(["council/settings at admin", "council/settings at admin", "read after off"]);
  assert.equal(val(await off.c.commit(val(await off.c.prepare({ slot: 2, on: false })), YES)).kept, true);
  const on = played(["read after off", "read after off", "read after on"], "on");
  assert.equal(val(await on.c.commit(val(await on.c.prepare({ slot: 2, on: true })), YES)).kept, true);
  for (const [got, name] of [[off, "off"], [on, "on"]] as const) {
    const out = got.sent.filter((r) => r.method === "POST");
    assert.deepEqual(out.map((r) => [r.path, r.body]), [[said(name).path, said(name).sent]]);
  }
});

test("P03 the mock answers as the real desktop did", async () => {
  const world = createDemoWorld({ clock: manualClock(), latencyMs: 0, paired: ["studio"] }), d = world.desktop(IDS.studio);
  const first = said("council/settings at admin").body as { reviewers: string[]; accounts: { key: string; label: string; ok: boolean; status: string }[] };
  addProviders(world, { [IDS.studio]: { reviewers: first.reviewers, accounts: first.accounts.map((a) => ({ key: a.key, label: a.label, why: a.ok ? "" : a.status, apiKey: a.status === "API key" })) } });
  for (const a of kept.answers) {
    d.setLevel(a.level as "admin");
    const got = await world.link.request({ nodeId: IDS.studio, method: a.method as "GET", path: a.path, ...(a.sent ? { body: a.sent } : {}) });
    assert.deepEqual([got.status, got.body], [a.status, a.body], a.name);
  }
});

test("P04 why two routes are never asked, and why switching stays on the desktop", () => {
  assert.equal(kept.tells["accounts"]!.sign_in_link, true); assert.equal(kept.tells["accounts"]!.tries_to_reach_out, true);
  assert.equal(kept.tells["acp/agents"]!.a_command, true);
  assert.equal(kept.tells["acp/agents"]!.part_of_a_key, true);
  // Every answer this part gets, to a change and to a refusal too, while a sign-in waits and keys are saved.
  assert.deepEqual(kept.tells["everything this part asks"], { sign_in_link: false, part_of_a_key: false, a_token: false, a_command: false, whole_email: false });
  assert.ok(kept.answers.every((a) => a.went_out === 0), "nothing here starts or reaches anything");
  assert.equal(kept.switching_is_unseen, true);
  assert.deepEqual(p.PROVIDER_ROUTES.map((r) => `${r.method} ${r.path}`), ["GET council/settings", "POST accounts"]);
  for (const r of p.PROVIDER_ROUTES) for (const lv of ["run", "work"]) assert.equal(said(`${r.method === "GET" ? "council/settings" : "write"} at ${lv}`).status, 403);
});

test("P05 what the words rest on is what the bridge does", () => {
  const r = kept.rests_on;
  assert.deepEqual([r["refused while on"], r["refused while off"]], [false, true]);
  // Null: whatever its chat has, else the machine's own login.
  assert.deepEqual([r["a queued prompt while on"], r["a queued prompt while off"], r["a cut turn while on"], r["a cut turn while off"]], [2, null, 2, null]);
  // A chat that waited for login 2's reset goes on with it though it is off, unless it was moved.
  assert.deepEqual([r["a parked chat while off"], r["a parked chat without a profile while off"], r["a parked chat moved to login 4 while off"]], [2, 2, null]);
  // Login 4 isn't signed in there: the desktop takes it all the same.
  assert.deepEqual([r["a new chat by default while on"], r["a new chat by default while off"]], ["2", "4"]);
  assert.deepEqual([r["a limit may move to it while on"], r["a limit may move to it while off"]], [true, false]);
  assert.equal(r["its sign-in stays"], true); assert.equal(r["logins share the chats"], true);
  assert.deepEqual(Object.keys(p.AGENTS).filter((a) => a !== "claude").sort(), Object.keys(kept.agents).sort());
  for (const [id, a] of Object.entries(kept.agents)) {
    const w = p.AGENTS[id]!.signIn;
    assert.deepEqual([/machine's own login/.test(w), /separate logins/.test(w), /an API key/.test(w) && !/no API key/.test(w)], [a.machine_login, a.separate_login, a.api_key], id);
  }
});

// ── What may never happen ────────────────────────────────────────────────────

test("P06 opening only reads, and only these routes", async () => {
  const d = demo();
  await d.book.open(d.id);
  assert.deepEqual(d.world.traffic.map((r) => `${r.method} ${r.path}`), ["GET /node/info", READ]);
  assert.equal(state(d.book.get(d.id).board, "kimi:"), "untested");
});

test("P07 what this app doesn't know is dropped, never shown", async () => {
  const row = { key: "claude:2", agent: "claude", label: "work", ok: false, signin: false, status: "see https://sign-in.invalid/?code=SECRET" };
  const read = (rows: unknown[], more: object = {}) => p.readAccounts({ reviewers: [], accounts: rows, ...more });
  const [a] = read([row])!;
  assert.equal(a!.state, "unknown"); assert.ok(!JSON.stringify([a, p.stateOf(a!)]).includes("SECRET")); assert.equal(p.fixed(a!), "unknown");
  assert.equal(read([{ ...row, status: "signed in" }])![0]!.state, "unknown", "it says no and yes at once");
  assert.equal(read([{ ...row, label: "a‮b\n c" }])![0]!.label, null, "hidden: it turns text around");
  for (const spoilt of [[row, row], [{ ...row, key: "claude:x" }], [{ ...row, agent: "codex" }], [{ ...row, ok: "yes" }], [null]]) assert.equal(read(spoilt), null);
  assert.equal(p.readAccounts({ accounts: [row] }), null);
  // Nor the desktop's own error text.
  const c = p.createProvidersClient({ async request() { return { status: 500, body: { error: "SECRET" } }; } }, A);
  c.allow(true);
  const got = await c.open();
  assert.ok(!got.ok && !JSON.stringify(got.problem).includes("SECRET"));
});

test("P08 no switch for the machine's own login, other agents or a login that isn't there", async () => {
  const d = demo();
  assert.equal(kind(await d.book.prepare(d.id, { slot: 1, on: false })), "invalid");
  assert.equal(kind(await d.book.prepare(d.id, { slot: 9, on: false })), "changed");
  assert.equal(kind(await d.book.prepare(d.id, { slot: 2, on: true })), "changed", "it is on already");
  await d.book.open(d.id);
  assert.deepEqual(d.book.get(d.id).board!.accounts.filter((a) => !p.fixed(a)).map((a) => a.slot), [2, 3, 4]);
  // Off, and without a name: nobody can say whose account would get the messages.
  assert.equal(kind(await d.book.prepare(IDS.laptop, { slot: 3, on: true })), "unavailable");
  assert.equal(d.posts(), 0);
});

test("P09 a change goes once, with a yes, and a second one for where messages go", async () => {
  const d = demo(), c = p.createProvidersClient(d.world.link, d.id);
  c.allow(true);
  const plan = val(await c.prepare({ slot: 2, on: false }));
  assert.equal(kind(await c.commit(plan, { confirmed: true } as unknown as p.Yes)), "invalid"); assert.equal(d.posts(), 0);
  assert.equal(kind(await c.commit(plan, { confirmed: false } as unknown as p.Yes)), "invalid");
  assert.equal(val(await c.commit(plan, YES)).kept, true);
  assert.equal(kind(await c.commit(plan, YES)), "invalid", "a plan works once");
  assert.deepEqual(d.studio.changes, [{ slot: 2, on: false }]);
  const lap = p.createProvidersClient(d.world.link, IDS.laptop);
  lap.allow(true);
  const last = val(await lap.prepare({ slot: 2, on: false }));
  assert.equal(kind(await lap.commit(plan, YES)), "invalid", "a plan of another desktop");
  assert.equal(last.last, true); assert.match(p.reviewOf(last).second, /no other login known to be ready/);
  assert.equal(val(await lap.commit(last, YES)).kept, true);
});

test("P10 anything the review rests on moved: nothing is sent", async () => {
  const moves: [string, (d: ReturnType<typeof demo>) => void, string][] = [
    ["turned off there", (d) => { d.studio.login(2).off = true; }, "changed"], ["another login took its number", (d) => { d.studio.login(2).label = "guest"; }, "changed"],
    ["it is gone", (d) => { d.studio.accounts = d.studio.accounts.filter((a) => a.key !== "claude:2"); }, "changed"], ["its sign-in ended", (d) => { d.studio.login(2).why = "not signed in"; }, "changed"],
    ["the other login went off", (d) => { d.studio.login(1).why = "not signed in"; }, "changed"], ["a login that isn't ready changed hands", (d) => { d.studio.login(4).label = "guest"; }, "changed"], ["reviews stopped using it", (d) => { d.studio.reviewers = []; }, "changed"],
    ["access was lowered", (d) => { d.world.desktop(d.id).setLevel("work"); }, "access"], ["the phone was removed", (d) => { d.world.desktop(d.id).removeDevice(); }, "refused"],
    ["another machine answers", (d) => { d.world.impostors.add(d.id); }, "wrong_machine"], ["it can't be reached", (d) => { d.world.down.add("lan"); }, "unreachable"],
  ];
  for (const [name, move, want] of moves) {
    const d = demo(), plan = await d.plan(2, false);
    move(d);
    const a = await d.book.send(plan, YES)!;
    assert.ok(a.phase === "failed" && a.problem.kind === want, `${name}: ${JSON.stringify(a)}`); assert.equal(d.posts(), 0, name);
    if (["access", "refused", "wrong_machine"].includes(want)) assert.equal(d.book.get(d.id).board, null, `${name}: its accounts leave the screen`);
  }
});

test("P11 a lost answer is not known: nothing goes again, and looking only reads", async () => {
  for (const what of ["reply", "request"] as const) {
    const d = demo(), plan = await d.plan(2, false);
    d.world.lose(what);
    assert.equal((await d.book.send(plan, YES)!).phase, "unsure"); assert.equal(d.studio.changes.length, what === "reply" ? 1 : 0);
    assert.equal(kind(await d.book.prepare(d.id, { slot: 4, on: false })), "conflict", "nothing else there while it is open");
    assert.equal(d.book.send(plan, YES), null);
    const posts = d.posts();
    await d.book.look(d.id);
    const a = d.book.act(d.id);
    assert.ok(a?.phase === "unsure" && a.fate === (what === "reply" ? "as_asked" : "as_before"));
    assert.equal(d.posts(), posts);
    d.book.settle(d.id); assert.equal(d.book.act(d.id), null);
  }
});

test("P12 a yes that wasn't kept, or can't be read back, isn't called done", async () => {
  const d = demo();
  d.studio.forgets = true;
  const a = await d.book.send(await d.plan(2, false), YES)!;
  assert.ok(a.phase === "done" && a.done.kept === false && p.endingOf(a).tone === "care");
  const e = demo(), plan = await e.plan(2, false), link = e.world.link.request.bind(e.world.link);
  e.world.link.request = async (r) => { const got = await link(r); if (r.method === "POST") e.studio.fails = true; return got; };
  const b = await e.book.send(plan, YES)!;
  assert.ok(b.phase === "done" && b.done.kept === null && p.endingOf(b).tone === "care"); assert.ok(e.book.get(e.id).problem);
});

test("P13 leaving the app ends a review, and holds back what wasn't sent", async () => {
  const d = demo(), old = await d.plan(2, false);
  d.book.leave();
  assert.equal(d.book.send(old, YES), null);
  // Left while it was being checked once more.
  d.book.allow(d.id);
  const plan = await d.plan(2, false), link = d.world.link.request.bind(d.world.link);
  d.world.link.request = async (r) => { const got = await link(r); if (r.path.endsWith("council/settings")) d.book.leave(); return got; };
  const a = await d.book.send(plan, YES)!;
  assert.ok(a.phase === "failed" && a.problem.kind === "left"); assert.equal(d.posts(), 0);
});

test("P14 unpaired: nothing leaves any more, and nothing of it is kept", async () => {
  const d = demo(), plan = await d.plan(2, false);
  await d.book.open(d.id); await d.book.open(IDS.laptop);
  const going = d.book.send(plan, YES)!;
  d.book.forget(d.id);
  assert.equal((await going).phase, "failed"); await settle();
  assert.equal(d.posts(), 0); assert.deepEqual([d.book.get(d.id).board, d.book.act(d.id)], [null, null]);
  assert.equal(d.book.send(plan, YES), null);
  assert.ok(d.book.get(IDS.laptop).board, "the other desktop stays");
  d.book.forgetAll(); assert.equal(d.book.get(IDS.laptop).board, null);
});

test("P15 the same name on two desktops: the change goes to the one in the review", async () => {
  const d = demo(), plan = await d.plan(2, false);
  await d.book.open(IDS.laptop);
  assert.equal(state(d.book.get(IDS.laptop).board, "claude:2"), "ready");
  const done = await d.book.send(plan, YES)!;
  assert.equal(done.phase, "done"); assert.equal(d.laptop.changes.length, 0); assert.equal(state(d.book.get(IDS.laptop).board, "claude:2"), "ready");
  assert.ok(p.reviewOf(plan).facts.some(([k, v]) => k === "Desktop" && v.includes(d.id.slice(0, 6))));
});

test("P16 run or work sees nothing, an older desktop says so, and a stale list can't be changed from", async () => {
  const d = demo();
  await d.book.open(IDS.attic); assert.equal(d.book.get(IDS.attic).problem?.kind, "access"); assert.ok(!d.world.traffic.some((r) => r.nodeId === IDS.attic && r.path !== "/node/info"));
  await d.book.open(IDS.tower); assert.ok(["unavailable", "access"].includes(d.book.get(IDS.tower).problem!.kind));
  await d.book.open(d.id); d.world.down.add("lan"); await d.book.open(d.id);
  const s = d.book.get(d.id); assert.ok(s.board && s.problem?.kind === "unreachable");
  d.world.down.clear(); d.world.desktop(d.id).setLevel("work"); await d.book.open(d.id);
  assert.equal(d.book.get(d.id).board, null);
});

test("P17 a review says what changes, for whom, and what doesn't", async () => {
  const d = demo(), off = p.reviewOf(await d.plan(2, false)), text = JSON.stringify(off);
  for (const w of ["work (login 2)", "Studio", "Every project", "refused from their next message", "Reviews on this desktop use it", "share the same chats", "sam (login 1)"]) assert.ok(text.includes(w), w);
  for (const w of ["go to another account", "can't see which are waiting", "machine's own login", "Can still go on with it after the reset", "looks the same", "No other desktop"]) assert.ok(text.includes(w), w);
  assert.match(off.second, /waiting prompts on Studio go to another account/);
  d.studio.login(4).off = true;
  const to = p.reviewOf(await d.plan(4, true)), on = JSON.stringify(to);
  assert.match(to.second, /whichever account is signed in as login 4 on Studio/); assert.ok(on.includes("can't see which account it is"));
  assert.ok(on.includes("doesn't sign it in") && on.includes("sends none by itself"));
  assert.ok(p.ON_DESKTOP.every((x) => x.why && x.how.startsWith("Settings, AI MANAGEMENT, ACCOUNTS")));
});

test("P18 the first read can save a setting there, so nothing asks for it before a person agreed", async () => {
  assert.deepEqual(kept.first_read, { "nothing saved before it": true, saves: { reviewers: ["claude:1", "codex:a_key"], projects: { codex: [] } }, "the next read saves nothing": true });
  const d = demo(), book = p.createProvidersBook(d.world.link, d.clock.now), councils = () => d.world.traffic.filter((r) => r.path.endsWith("council/settings")).length;
  await book.open(d.id); await book.open(d.id); book.leave(); await book.open(d.id);     // opened, looked at again, left and come back to
  assert.equal(kind(await book.prepare(d.id, { slot: 2, on: false })), "ask");
  assert.deepEqual([book.get(d.id).problem?.kind, book.get(d.id).allowed, councils(), d.studio.saved], ["ask", false, 0, false]);
  assert.ok(p.FIRST_READ.body("Studio").includes("for good") && /reviewers/.test(p.FIRST_READ.body("Studio")));
  for (const w of [/names of the accounts/, /can be an email/, /names of the projects/]) assert.match(p.FIRST_READ.names("Studio"), w);
  book.allow(d.id); assert.equal(councils(), 0); await book.open(d.id);
  assert.ok(book.get(d.id).board && d.studio.saved); assert.equal(d.laptop.saved, false, "a yes is for one desktop");
  // Shut out, or paired anew: it is asked again.
  d.world.desktop(d.id).setLevel("run"); await book.open(d.id); assert.equal(book.get(d.id).problem?.kind, "access");
  d.world.desktop(d.id).setLevel("admin"); await book.open(d.id); assert.equal(book.get(d.id).problem?.kind, "ask");
  book.allow(d.id); book.forget(d.id); await book.open(d.id); assert.equal(book.get(d.id).problem?.kind, "ask");
});

test("P19 a review doesn't outlive losing access, also when it comes back the same", async () => {
  const d = demo(), plan = await d.plan(2, false), desk = d.world.desktop(d.id);
  desk.setLevel("work"); await d.book.open(d.id);
  desk.setLevel("admin"); d.book.allow(d.id); await d.book.open(d.id);
  assert.ok(d.book.get(d.id).board); assert.equal(d.book.send(plan, YES), null); assert.equal(d.posts(), 0);
});

test("P20 another account under the same number can't be seen, so every review says so", async () => {
  assert.deepEqual(kept.a_swapped_account_looks_the_same, { "the same words before the @": true, "other words before the @": false, "a given name, any email": true });
  const d = demo();
  for (const slot of [2, 4]) assert.ok(p.reviewOf(await d.plan(slot, false)).facts.some(([k, v]) => k === "Whose account it is" && v.includes("looks the same")));
});

test("P22 a name that could be more than a name is kept nowhere, and neither it nor one of two alike can be agreed to", async () => {
  const unsafe = ["lee@home.invalid", "lee＠home.invalid", "https://sign-in.invalid/x", "www.sign-in.invalid", "sk-invented-1234", "ghp_invented1234", "a1B2c3D4e5F6g7H8i9J0k1L2", "npx tool --key x", "KEY=invented", "$(run)", "a\u202eb", "a\nb", "a\u200bb", "x".repeat(41), "very long ".repeat(9)];
  for (const label of unsafe) {
    const d = demo(); d.studio.login(2).label = label;
    await d.book.open(d.id);
    const a = d.book.get(d.id).board!.accounts.find((x) => x.slot === 2)!;
    assert.deepEqual([a.label, a.hidden, p.fixed(a), p.accountName(a)], [null, true, "hidden", "Login 2"], label);
    assert.ok(!JSON.stringify(d.book.get(d.id)).includes(label));
    for (const on of [false, true]) assert.equal(kind(await d.book.prepare(d.id, { slot: 2, on })), "unavailable", label);
    assert.equal(d.posts(), 0, label);
  }
  for (const label of ["work", "Work 2", "sam.b", "Zoë’s login", "task-desk", "仕事"]) assert.equal(p.readAccounts({ reviewers: [], accounts: [{ key: "claude:2", agent: "claude", label, ok: true, status: "signed in" }] })![0]!.label, label);
  const d = demo();
  for (const slot of [6, 7]) assert.equal(kind(await d.book.prepare(d.id, { slot, on: false })), "unavailable", "team and Team");
  // It becomes one of two, or unsafe, after the review.
  for (const change of [() => { d.studio.login(4).label = "WORK"; }, () => { d.studio.login(4).label = "old"; d.studio.login(2).label = "work@home.invalid"; }]) {
    d.studio.login(2).label = "work"; d.studio.login(4).label = "old";
    const plan = await d.plan(2, false); change();
    const a = await d.book.send(plan, YES)!;
    assert.ok(a.phase === "failed" && a.problem.kind === "changed"); d.book.settle(d.id);
  }
  assert.equal(d.posts(), 0);
});

test("P23 the accounts are read when a person asks, and by nothing else", async () => {
  const d = demo(), councils = () => d.world.traffic.filter((r) => r.path.endsWith("council/settings")).length;
  await d.book.open(d.id); assert.equal(councils(), 1);
  // Left and opened again: gone, and asked for anew.
  d.book.leave();
  assert.deepEqual([d.book.get(d.id).board, d.book.get(d.id).allowed, d.book.get(d.id).problem?.kind], [null, false, "ask"]);
  await d.book.open(d.id); assert.equal(councils(), 1); assert.equal(d.book.get(d.id).problem?.kind, "ask");
  // What was changed there meanwhile is said, and not read again by itself.
  d.book.allow(d.id); await d.book.open(d.id);
  const plan = await d.plan(2, false); d.studio.login(2).off = true;
  assert.equal((await d.book.send(plan, YES)!).phase, "failed"); await settle();
  assert.equal(councils(), 4, "opened, reviewed, and read before sending");
  assert.ok(d.book.get(d.id).board && d.book.get(d.id).problem?.kind === "changed");
  // A read that is on its way when the page is left brings nothing.
  const going = d.book.open(d.id); d.book.leave(); await going;
  assert.equal(d.book.get(d.id).board, null);
  const page = readFileSync(new URL("../../mobile/src/providers/ProvidersPage.tsx", import.meta.url), "utf8");
  assert.equal(page.match(/book\.open\(/g)!.length, 3, "when it opens, which reads no account, and from two buttons");
  assert.match(page, /book\.allow\(id\)/); assert.match(page, /FIRST_READ\.names\(name\)/);
});

test("P21 no screen of this part reaches past the client, stores anything or opens a link", () => {
  const dir = new URL("../../mobile/src/providers/", import.meta.url), shared = new URL("../../shared/providers/", import.meta.url);
  const text = [dir, shared].flatMap((d) => readdirSync(d).map((f) => readFileSync(new URL(f, d), "utf8"))).join("\n").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  // Closing the page counts as leaving: nobody would hear of the app going to the background any more.
  assert.match(text, /sub\.remove\(\); book\.leave\(\)/);
  assert.doesNotMatch(text, /AsyncStorage|Linking|Clipboard|fetch\(|console\.|contract\//);
  assert.doesNotMatch(text, /acp\/agents|login_begin|login_submit|provider-usage|policy\/default|auto_switch|TextInput/);
});
