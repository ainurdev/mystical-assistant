/**
 * node --test contract/usage/usage.check.ts
 *
 * answers.json is the independent side: contract/usage/real_answers.py got it from the real
 * handlers. The client is played against it and the mock is held to it. The rest is behaviour,
 * by an id each (U01…) for the report.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import type { NodeLink } from "../../shared/node/index.ts";
import * as u from "../../shared/usage/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { account, busyWeek, createUsageDemo } from "./mock.ts";

interface Said { name: string; level: string; path: string; status: number; body: Record<string, any>; provider_reads: number }
const { answers, now: NOW } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[]; now: number };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };
const val = <T>(r: u.UsageResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: { ok: boolean; problem?: { kind: string } }) => (r.ok ? "ok" : r.problem!.kind);
const A = "a".repeat(32), SURE = { asked: true } as const, id = (n: number) => n.toString(16).padStart(32, "0");

/** A desktop that answers by path: with what the real one said, or with `body`. */
function played(of: string[] | Record<string, unknown>) {
  const link: NodeLink = { async request(r) {
    if (r.path === "/node/info") return { status: 200, body: { id: A, level: "admin" } };
    if (!Array.isArray(of)) return { status: 200, body: Object.entries(of).find(([p]) => r.path.includes(p))?.[1] ?? {} };
    const a = of.map(said).find((x) => x.path === r.path);
    return { status: a?.status ?? 500, body: a?.body ?? { error: `not recorded: ${r.path}` } };
  } };
  return u.createUsageClient(link, A);
}
function demo() {
  const clock = manualClock(), { world, usage } = createUsageDemo({ clock, latencyMs: 0, paired: ["studio", "laptop", "attic", "tower"] });
  const book = u.createUsageBook(world.link, clock.now), long = { id: IDS.longChat, project: "/shop" };
  const asked = (what: string) => world.traffic.filter((r) => r.path.includes(what)).length;
  return { clock, world, book, long, asked, studio: usage.get(IDS.studio)!, laptop: usage.get(IDS.laptop)!, at: () => book.get(IDS.studio), open: () => book.refresh(IDS.studio, long, "this") };
}

// ── Against the desktop's own answers ────────────────────────────────────────

test("U01 the client reads what the real desktop answers about a chat", async () => {
  const c = played(["the chats at work", "a chat with a log at work", "no log", "the kept turns at work", "tokens never reported", "no turn yet", "a chat that isn't there"]);
  assert.deepEqual(val(await c.context(id(1), "/shop")), { tokens: 84000, of: 150000, compacts: "set", point: 150000, agent: "claude", account: "1" });
  assert.equal(val(await c.context(id(2), "/shop"))!.tokens, null, "never measured isn't empty");
  assert.equal(val(await c.context(id(9), "/shop")), null);
  const log = val(await c.spent(id(1)));
  assert.ok(log.from === "log");
  assert.deepEqual([log.window, log.peak, log.total, log.fresh, log.reread, log.compactions], [84000, 84000, 125200, 3220, 121980, 0]);
  assert.equal(log.kinds.reduce((a, k) => a + k.tokens, 0), log.total); assert.equal(log.kinds[0]!.kind, "startup");
  assert.deepEqual(log.time, { claude: 510, tools: 90, helpers: 0, you: 0, away: 0 });
  assert.deepEqual(val(await c.spent(id(2))), { from: "turns", turns: 2, tokens: { in: 100, out: 200, cacheWritten: 300, cacheRead: 400 }, seconds: 6600, waiting: 0 });
});

test("U02 the week is the desktop's own, and tokens nobody reported stay unknown", async () => {
  const c = played(["this week", "last week"]), w = val(await c.week("this")), before = val(await c.week("last"));
  assert.equal(w.offset, 3600); assert.equal(u.weekName(w), "21 Dec to 27 Dec");
  assert.deepEqual(u.nowIn(w, NOW * 1000), { day: 4, hour: 10 });
  assert.deepEqual(u.todayIn(w, NOW * 1000), { turns: 2, seconds: 600 });
  assert.deepEqual([w.turns, w.chats, w.seconds, w.before.seconds], [4, 3, 1890, 1800]);
  assert.equal(before.tokens, null); assert.equal(before.before.seconds, 0); assert.equal(u.change(before.seconds, before.before.seconds), null, "nothing to compare with");
  assert.equal(u.todayIn(before, NOW * 1000), null);
  for (const h of [-10, -5, 0, 5.5, 13]) assert.equal(u.offsetOf(1797811200 - h * 3600), h * 3600);
});

test("U03 the limits as the real desktop gives them: used up, signed out, still being read", async () => {
  const c = played(["the limits, right after"]), { accounts: [one, two, codex, kimi], unreadable } = val(await c.limits(SURE));
  assert.deepEqual([one!.state, two!.state, codex!.state, kimi!.state, unreadable], ["read", "signed_out", "blocked", "signed_out", 0]);
  assert.deepEqual(one!.windows.map((w) => [w.name, w.percent, w.resets && new Date(w.resets).toISOString()]),
    [["5-hour session", 62, "2026-12-25T16:00:00.000Z"], ["week, all models", 31, "2026-12-28T08:00:00.000Z"], ["week, Fable only", 8, null]]);
  assert.equal(u.creditsLine(one!.credits), "Credits used: 1,250 of 5,000 USD"); assert.match(codex!.reason!, /out of credits/);
  const first = val(await played(["the limits, first time"]).limits(SURE)).accounts[2]!;
  assert.deepEqual([first.state, first.windows, first.readAt], ["reading", [], null]);
});

test("U04 levels and provider reads are the desktop's own, and the mock says the same", async () => {
  for (const r of u.USAGE_ROUTES) {
    const rx = new RegExp(`^/node/api/${r.path.replace("{id}", "[0-9a-f]+")}(\\?|$)`), all = answers.filter((a) => rx.test(a.path) && a.status !== 404);
    for (const level of ["run", "work", "admin"]) {
      const may = ["run", "work", "admin"].indexOf(level) >= ["run", "work", "admin"].indexOf(r.level);
      for (const a of all.filter((x) => x.level === level)) assert.equal(a.status, may ? 200 : 403, `${r.path} at ${level}`);
    }
    assert.ok(all.some((a) => a.status === 200) && all.some((a) => a.status === 403), r.path);
    assert.equal(all.some((a) => a.provider_reads > 0), r.asksProviders, `${r.path} asks providers`);
  }
  // The same questions to the mock: status, the names of the fields, and what each would cost.
  const { world, studio } = demo(), shape = (x: any): any => (Array.isArray(x) ? (x.length ? [shape(x[0])] : []) : x && typeof x === "object" ? Object.keys(x).sort() : typeof x);
  const ask = async (path: string, level: "run" | "work" | "admin") => { world.desktop(IDS.studio).setLevel(level); return world.link.request({ nodeId: IDS.studio, method: "GET", path: `/node/api/${path}` }); };
  for (const level of ["run", "work"] as const) for (const p of ["report", "provider-usage"]) assert.equal((await ask(p, level)).status, 403);
  assert.equal(studio.providerReads.length, 0, "a refusal costs nothing");
  const report = (await ask("report", "admin")).body as any, real = said("this week").body;
  assert.deepEqual(shape(report), shape(real)); assert.deepEqual(shape(report.totals), shape(real.totals)); assert.deepEqual(shape(report.days), shape(real.days)); assert.deepEqual(shape(report.prev), shape(real.prev));
  const got = (await ask("provider-usage", "admin")).body as any, want = said("the limits, first time").body;
  assert.deepEqual(shape(got.providers), shape(want.providers)); assert.deepEqual(shape(got.providers[0].windows), shape(want.providers[0].windows));
  assert.deepEqual([studio.providerReads.length, (await ask("provider-usage", "admin"), studio.providerReads.length)], [3, 3], "kept for five minutes");
});

// ── What may never happen ────────────────────────────────────────────────────

test("U05 opening, coming back and trying again never ask for the limits; one tap asks once", async () => {
  const d = demo();
  for (let i = 0; i < 3; i++) await d.open();
  await d.book.refresh(IDS.studio, d.long, "last");
  assert.equal(d.asked("provider-usage"), 0); assert.equal(d.studio.providerReads.length, 0);
  // @ts-expect-error it takes a person's word
  await d.book.readLimits(IDS.studio); assert.equal(kind(await u.createUsageClient(d.world.link, IDS.studio).limits({} as never)), "invalid");
  assert.equal(d.asked("provider-usage"), 0);
  await Promise.all([d.book.readLimits(IDS.studio, SURE), d.book.readLimits(IDS.studio, SURE), d.open()]);
  assert.equal(d.asked("provider-usage"), 1, "two taps, one question"); assert.equal(d.at().limits.value!.accounts.length, 4);
  await d.open();
  assert.equal(d.asked("provider-usage"), 1); assert.ok(d.at().limits.value, "kept while the app runs");
});

test("U06 a lost answer to the limits isn't asked again by itself, and says it isn't known", async () => {
  const d = demo();
  await d.open(); d.world.lose("reply", (r) => r.path.includes("provider-usage"));
  await d.book.readLimits(IDS.studio, SURE); await d.open();
  assert.equal(d.asked("provider-usage"), 1); assert.equal(d.at().limits.value, null); assert.equal(d.at().limits.problem!.kind, "unreachable"); assert.equal(d.at().limits.loading, false);
});

test("U07 less access takes away what it covered, also what was still on its way", async () => {
  const d = demo(), there = d.world.desktop(IDS.studio);
  await d.open(); await d.book.readLimits(IDS.studio, SURE);
  assert.ok(d.at().week.value && d.at().limits.value && d.at().spent.value);
  there.setLevel("work"); await d.open();
  assert.deepEqual([d.at().level, d.at().week.value, d.at().limits.value], ["work", null, null]); assert.ok(d.at().spent.value && d.at().context.value);
  await d.book.readLimits(IDS.studio, SURE); assert.equal(d.asked("provider-usage"), 1, "not even asked at work");
  there.setLevel("run"); await d.open(); assert.deepEqual([d.at().spent.value, d.at().context.value, d.at().level], [null, null, "run"]);
  there.setLevel("admin"); await d.open();
  const late = d.open(); await new Promise((r) => setImmediate(r)); d.book.saw(IDS.studio, "run"); await late;
  assert.deepEqual([d.at().week.value, d.at().spent.value], [null, null]);
});

test("U08 removed, refused, another machine, forgotten: nothing of it stays, and no late answer brings it back", async () => {
  for (const [how, want] of [["removed", "refused"], ["network", "refused"], ["impostor", "wrong_machine"]] as const) {
    const d = demo(); await d.open(); await d.book.readLimits(IDS.studio, SURE);
    if (how === "removed") d.world.desktop(IDS.studio).removeDevice(); else if (how === "network") d.world.desktop(IDS.studio).setNetwork("tailscale"); else d.world.impostors.add(IDS.studio);
    if (how === "network") d.world.desktop(IDS.studio).spec.portStaysOpen = true;
    await d.open();
    const { week, limits, spent, context, problem, level } = d.at();
    assert.deepEqual([week.value, limits.value, spent.value, context.value, level, problem!.kind], [null, null, null, null, null, want], how);
  }
  const d = demo(); await d.open();
  const late = Promise.all([d.open(), d.book.readLimits(IDS.studio, SURE)]); d.book.forget(IDS.studio); await late;
  assert.equal(d.at().week.value, null); assert.equal(d.at().limits.value, null); assert.equal(d.at().limits.loading, false);
});

test("U09 silence keeps the last figures and marks them as old", async () => {
  const d = demo(); await d.open(); const { week, spent } = d.at(), at = week.at;
  d.clock.step(600_000); d.world.down.add("lan"); await d.open();
  assert.deepEqual([d.at().week.value, d.at().week.fresh, d.at().week.at, d.at().spent.value, d.at().problem!.kind], [week.value, false, at, spent.value, "unreachable"]);
  d.world.down.clear(); d.studio.fails.add("report"); await d.open();
  assert.deepEqual([d.at().problem, d.at().week.fresh, d.at().week.problem!.kind, d.at().spent.fresh], [null, false, "desktop", true], "one route failing leaves the others");
});

test("U10 two desktops never share a figure, not even for the same login number, and a chat's don't pass to another", async () => {
  const d = demo(); d.world.desktop(IDS.laptop).setLevel("admin");
  await Promise.all([d.open(), d.book.refresh(IDS.laptop, { id: IDS.laptopChat, project: "/shop" }, "this"), d.book.readLimits(IDS.studio, SURE), d.book.readLimits(IDS.laptop, SURE)]);
  const s = d.at(), l = d.book.get(IDS.laptop);
  assert.notEqual(s.week.value!.turns, l.week.value!.turns); assert.deepEqual([s.week.value!.offset, l.week.value!.offset], [3600, -18000]);
  assert.deepEqual([s, l].map((x) => x.limits.value!.accounts[0]!.who), ["you@example.com", "laptop@example.com"]);
  d.book.forget(IDS.laptop); assert.equal(d.at(), s, "forgetting one leaves the other as it was");
  const next = d.book.refresh(IDS.studio, { id: IDS.shortChat, project: "/notes" }, "this");
  assert.deepEqual([d.at().context.value, d.at().spent.value], [null, null], "at once, before the new ones are in"); await next;
  assert.equal(d.at().context.value!.chat!.tokens, 131_000); assert.equal(d.at().spent.value!.from, "turns");
});

test("U11 an older desktop: said as it is, and its transcript isn't taken for figures", async () => {
  const d = demo(); await d.book.refresh(IDS.tower, { id: IDS.towerChat, project: "/archive" }, "this"); await d.book.readLimits(IDS.tower, SURE);
  const t = d.book.get(IDS.tower);
  assert.deepEqual([t.spent.problem!.kind, t.week.problem!.kind, t.limits.problem!.kind], ["unavailable", "unavailable", "unavailable"]);
});

// ── Figures ──────────────────────────────────────────────────────────────────

test("U12 what can't be read is unknown, never 0, and text from there is only text", async () => {
  const bad = account({ provider: "claude", label: "‮Claude\u0000 <b>x</b>", who: "a".repeat(500), windows: [{ id: "x", name: "", tag: "", percent: "62" as never, resets_at: "soon", severity: "normal" }] });
  const c = played({ "provider-usage": { providers: [bad, null, { provider: "x" }] }, report: { ...said("this week").body, hours: [[1]], days: [{ day: "2026-12-25", turns: null }], totals: { turns: 4, elapsed: -1, tokens: { in: 1 } } }, meter: { window: { total: null }, spent: { total: "9", kinds: { claude: null } } }, "?project": { sessions: [{ id: id(1), ctx_tokens: 0, agent: "claude" }] } });
  const { accounts: [a], unreadable } = val(await c.limits(SURE));
  assert.equal(unreadable, 2); assert.deepEqual([a!.windows[0]!.percent, a!.windows[0]!.resets, a!.label, a!.who.length], [null, null, "Claude  <b>x</b>", 120]);
  const w = val(await c.week("this"));
  assert.deepEqual([w.seconds, w.chats, w.tokens, w.hours, w.days, u.todayIn(w, NOW * 1000)], [null, null, null, null, null, null]);
  const s = val(await c.spent(id(1))); assert.ok(s.from === "log"); assert.deepEqual([s.window, s.total, s.peak, s.helpers, s.compactions, s.time.you, s.kinds], [null, null, null, null, null, null, []]);
  const x = val(await c.context(id(1), "/shop"))!; assert.deepEqual([x.tokens, x.of, u.fullness(x), x.account], [null, null, null, null]);
  assert.equal(kind(await played({ report: { since: 5 } }).week("this")), "desktop");
});

test("U13 long numbers, times and names", () => {
  assert.deepEqual([0, 950, 12_345, 999_700, 48_213_900, 7.3e9, 4.1e13].map(u.count), ["0", "950", "12K", "1.0M", "48.2M", "7.3B", "41.0T"]);
  assert.equal(u.full(48213900), "48,213,900"); assert.deepEqual([45, 720, 12_600, 9e6].map(u.span), ["45s", "12m", "3.5h", "2,500h"]); assert.equal(u.spokenSpan(12_660), "3 hours 31 minutes");
  const t = NOW * 1000; assert.match(u.resetLine(t + 7_500_000, t), /^Resets .+, in 2h 05m$/); assert.match(u.resetLine(t - 1, t), /^Was due/); assert.equal(u.resetLine(null, t), "Reset time not given");
  assert.deepEqual([...u.projectNames(["/work/api", "/home/api", "/shop", "/"], { "/shop": "Shop" }).values()], ["work/api", "home/api", "Shop", "No project"]);
  assert.equal(u.share(1, 1000), "<1%"); assert.equal(u.sumOf([1, null]), null);
  const no = { has: false, unlimited: false, balance: null, currency: null, used: null, limit: null };
  assert.equal(u.creditsLine(no), "No credits left"); assert.equal(u.creditsLine({ ...no, has: true }), "Has credits, amount not given"); assert.equal(u.creditsLine(null), null);
});

test("U14 a chat's account is marked only when the desktop named it", async () => {
  const d = demo(); await d.open(); await d.book.readLimits(IDS.studio, SURE);
  const l = d.at().limits.value!, c = d.at().context.value!.chat!;
  assert.equal(u.accountOf(l, c), l.accounts[0]); assert.equal(u.accountOf(l, { ...c, account: null }), null); assert.equal(u.accountOf(l, { ...c, agent: "gemini", account: "" }), null);
});

test("U15 nothing that ships loads a mock or holds a made-up figure", () => {
  for (const dir of ["../../shared/usage/", "../../mobile/src/usage/"]) for (const f of readdirSync(new URL(dir, import.meta.url))) {
    const s = readFileSync(new URL(dir + f, import.meta.url), "utf8");
    assert.doesNotMatch(s, /from\s+"[^"]*(contract|mock)[^"]*"/, f); assert.doesNotMatch(s, /example\.com|createUsageDemo|addUsage/, f);
    if (dir.includes("mobile")) assert.doesNotMatch(s, /\bfetch\(|Linking|WebView|dataDetectorType/, f);
  }
});

// ── A scale isn't a compact point ────────────────────────────────────────────

const ROW = { id: id(1), project: "/shop", origin: "dashboard", agent: "claude", slot: 1, node: "", ctx_tokens: 148_000, ctx_window: 150_000, autocompact: "150000" };
const read = async (more: object) => val(await played({ "?project": { sessions: [{ ...ROW, ...more }] } }).context(id(1), "/shop"))!;

test("U20 a number is called the compact point only when this chat's turns use it", async () => {
  const set = await read({}), said = u.contextWords(set, "Studio");
  assert.deepEqual([set.compacts, set.point, set.of, said.value, said.part, said.tone], ["set", 150000, 150000, "About 99%", 99, "bad"]);
  assert.match(said.lines[0]!, /set to compact at 150,000 tokens$/);
  const cases: [string, object, u.Compacts, number | null, RegExp][] = [
    ["Auto", { autocompact: "auto", ctx_window: 150_000 }, "auto", 150_000, /on Auto: Claude decides/], ["nothing set", { autocompact: null, ctx_window: 1_000_000 }, "unset", 1_000_000, /No compact point is set/],
    ["another agent, old point", { agent: "codex", slot: null }, "agent", null, /150,000 tokens is still saved from before\. It is only for Claude/], ["another agent", { agent: "kimi", slot: null, autocompact: null, ctx_window: 150_000 }, "agent", 150_000, /another agent/],
    ["another machine, old point", { node: "f".repeat(32) }, "elsewhere", null, /another machine, so the compact point of 150,000 tokens saved on Studio isn't used/], ["another machine", { node: "f".repeat(32), autocompact: "auto" }, "elsewhere", 150_000, /doesn't know where it compacts there/],
    ["a copy", { origin: "mirror:f", mirror: { node: "f" } }, "elsewhere", null, /isn't used/], ["a machine's project", { project: "@lab/shop" }, "elsewhere", null, /isn't used/],
    ["its turn is on another agent now", { slot: null }, "unknown", null, /doesn't say plainly/], ["a teammate's", { origin: "team:x" }, "unknown", null, /doesn't say plainly/], ["no agent named", { agent: undefined }, "unknown", null, /doesn't say plainly/], ["no place named", { node: undefined }, "unknown", null, /doesn't say plainly/],
    ["the meter says otherwise", { ctx_window: 640_000 }, "unknown", null, /doesn't say plainly/], ["no setting in the row", { autocompact: undefined }, "unknown", null, /doesn't say plainly/], ["a point no desktop takes", { autocompact: "5000", ctx_window: 5000 }, "unknown", null, /doesn't say plainly/],
  ];
  for (const [name, more, compacts, of, words] of cases) {
    const c = await read(more), w = u.contextWords(c, "Studio"), text = w.lines.join(". ");
    assert.deepEqual([c.compacts, c.of, w.value, w.tone], [compacts, of, "148K tokens", "ok"], name);
    assert.equal(w.part, of === null ? null : Math.round(14_800_000 / of), name); assert.match(text, words, name);
    assert.doesNotMatch(text, /is set to compact/, name); assert.equal(/Studio's display scale\. That isn't the model's limit, and not a point/.test(text), of !== null, name);
  }
  assert.equal(u.contextWords(await read({ ctx_tokens: null, autocompact: null }), "Studio").value, "Not measured yet");
});

test("U21 the sample desktops hold each case, and a chat that moves loses its point at the next look", async () => {
  const d = demo(), at = async (chat: string, project: string) => { await d.book.refresh(IDS.studio, { id: chat, project }, "this"); return d.at().context.value!.chat!; };
  assert.deepEqual([(await at(IDS.longChat, "/shop")).compacts, (await at(IDS.shortChat, "/notes")).compacts, (await at(IDS.editorChat, "/labs/weather")).compacts, (await at(IDS.mirrorChat, "/shop")).compacts], ["unset", "set", "agent", "elsewhere"]);
  await d.book.refresh(IDS.laptop, { id: IDS.laptopChat, project: "/shop" }, "this"); assert.equal(d.book.get(IDS.laptop).context.value!.chat!.compacts, "auto");
  Object.assign(d.studio.spec.context![IDS.shortChat]!, { agent: "codex", slot: null });
  const moved = await at(IDS.shortChat, "/notes"); assert.deepEqual([moved.compacts, moved.point, moved.of], ["agent", 150000, null]);
});

// ── Sharing the week ─────────────────────────────────────────────────────────

async function sharing(projects?: string[]) {
  const d = demo(), sent: string[] = [], ask: u.ShareAsk = { machine: { id: IDS.studio, name: "Studio", state: "online" }, which: "this" };
  if (projects) d.studio.spec.week = (now, back) => { const w = busyWeek(now, back, { offset: 3600, scale: 1, projects: [] }); return { ...w, projects: projects.map((project, i) => ({ project, sessions: 1, turns: 2, elapsed: 9000 - i, tokens: 5 })) }; };
  await d.open();
  const share = u.createWeekShare(d.book, (t) => { sent.push(t); }, d.clock.now), off = share.watch();
  return { ...d, sent, ask, share, off };
}

test("U16 nothing is shared before the review, and then exactly what it showed, once", async () => {
  const d = await sharing(["/shop", "/a", "/b", "/c", "/d", "/e", "/f", "/g"]);
  d.share.open(d.ask); const { text, projects, lastKnown } = d.share.get().review!;
  assert.deepEqual([d.sent.length, projects, lastKnown], [0, 8, false]);
  assert.match(text, /^Week 21 Dec to 27 Dec on Studio\nRead 25 Dec \d\d:\d\d\n/);
  assert.equal(text.split("\n").length, 3 + 2 + 8 + 1, "every project, folded on screen or not");
  d.share.cancel(); assert.equal(d.share.confirm(d.ask), false); assert.deepEqual(d.sent, []);
  d.share.open(d.ask); assert.equal(d.share.confirm(d.ask), true); assert.equal(d.share.confirm(d.ask), false); assert.deepEqual(d.sent, [text]);
  await d.book.readLimits(IDS.studio, SURE); d.share.open(d.ask);
  assert.doesNotMatch(d.share.get().review!.text, /example\.com|spare|Codex|[0-9a-f]{32}|token/i, "no account, limit or id");
});

test("U17 names in the shared text hold no path, no extra column or line, and no formula", async () => {
  const keys = ["/work/api", "/home/you/api", "/", "/x/given", "/x/evil", "/x/=HYPERLINK(1)", "/x/-home-you-secret", "/x/wide", "/x/win", "/x/mail", "/x/\u202e\u200b", "/x/+1", "/x/caf\u00e9 R&D"];
  const d = await sharing(keys);
  d.ask.names = { "/x/given": "clients/acme", "/x/evil": "a\tb|c\nd\r\u2028e;f,g", "/x/wide": "\uff1dSUM(A1)\uff5cz", "/x/win": "C:\\Users\\you", "/x/mail": "you@example.com" };
  d.share.open(d.ask); d.share.confirm(d.ask);
  const rows = d.sent[0]!.split("\n").slice(5, -1);
  assert.deepEqual(rows.map((r) => r.split(" | ")[0]!.slice(2)), ["1. api", "2. api", "3. No project", "4. Unnamed project", "5. a b c d e f g", "6. HYPERLINK(1)", "7. Unnamed project", "8. SUM(A1) z", "9. Unnamed project", "10. Unnamed project", "11. Unnamed project", "12. 1", "13. caf\u00e9 R&D"]);
  for (const r of rows) { assert.equal(r.split("|").length, 6, r); assert.doesNotMatch(r, /[\u0000-\u001f\u007f-\u009f\u2028\u2029/\\]|\|\s*[=+@-]/, r); }
  assert.doesNotMatch(d.sent[0]!, /home|Users|acme|work/);
  for (const [n, want] of [["you@arda", "a desktop"], ["/home/you", "a desktop"], ["=Studio\t|x", "Studio x"]] as const) { d.share.open({ ...d.ask, machine: { ...d.ask.machine, name: n } }); assert.equal(d.share.get().review!.text.split("\n")[0], `Week 21 Dec to 27 Dec on ${want}`); }
});

test("U18 last known figures say so in the review and in the text", async () => {
  const d = await sharing(), last = () => { const r = d.share.get().review!; return r.lastKnown && /\nLAST KNOWN, read 25 Dec \d\d:\d\d\. It may have changed since\.\n/.test(r.text); };
  d.share.open(d.ask); assert.equal(last(), false);
  d.world.down.add("lan"); await d.open();
  assert.deepEqual(d.share.get(), { review: null, closed: "changed" }, "it was reviewed as current");
  d.share.open(d.ask); assert.equal(last(), true); const { text } = d.share.get().review!; d.share.confirm(d.ask); assert.deepEqual(d.sent, [text]);
  d.world.down.clear(); await d.open(); d.share.open(d.ask); assert.equal(last(), false);
  for (const state of ["offline", "connecting", "unknown"]) { d.share.open({ ...d.ask, machine: { ...d.ask.machine, state } }); assert.equal(last(), true, state); }
  d.share.open(d.ask); d.clock.step(4 * 86_400_000); assert.equal(d.share.confirm(d.ask), false, "the week ended meanwhile");
  d.share.open(d.ask); assert.equal(last(), true); assert.equal(d.sent.length, 1);
});

test("U19 a review closes when the desktop, week, figures or access change, or the app is left; nothing goes out", async () => {
  const ways: [string, u.Closed | null, (d: Awaited<ReturnType<typeof sharing>>) => unknown][] = [
    ["less access, heard", "access", (d) => d.book.saw(IDS.studio, "work")],
    ["less access, found", "access", (d) => { d.world.desktop(IDS.studio).setLevel("run"); return d.open(); }],
    ["unpaired there", "access", (d) => { d.world.desktop(IDS.studio).removeDevice(); return d.open(); }],
    ["another machine", "access", (d) => { d.world.impostors.add(IDS.studio); return d.open(); }],
    ["forgotten", "access", (d) => d.book.forget(IDS.studio)], ["all forgotten", "access", (d) => d.book.forgetAll()],
    ["marked removed", "access", (d) => d.share.update({ ...d.ask, machine: { ...d.ask.machine, state: "removed" } })],
    ["read again", "changed", (d) => d.open()],
    ["other week", "changed", async (d) => { await d.book.refresh(IDS.studio, d.long, "last"); d.share.update({ ...d.ask, which: "last" }); }],
    ["other names", "changed", (d) => d.share.update({ ...d.ask, names: { "/shop": "Shop two" } })],
    ["other desktop", "changed", async (d) => { d.world.desktop(IDS.laptop).setLevel("admin"); await d.book.refresh(IDS.laptop, null, "this"); d.share.update({ ...d.ask, machine: { ...d.ask.machine, id: IDS.laptop } }); }],
    ["background", "left", (d) => d.share.left()], ["tab closed", null, (d) => d.off()], ["cancelled", null, (d) => d.share.cancel()],
  ];
  for (const [name, closed, happen] of ways) {
    const d = await sharing(); d.share.open(d.ask); assert.ok(d.share.get().review, name);
    await happen(d);
    assert.deepEqual(d.share.get(), { review: null, closed }, name);
    assert.equal(d.share.confirm(d.ask), false, name); assert.deepEqual(d.sent, [], name); assert.equal(d.studio.providerReads.length, 0, name);
  }
  // Without hearing of it: the tap itself looks once more.
  const d = await sharing(); d.off(); d.share.open(d.ask); d.book.saw(IDS.studio, "work");
  assert.equal(d.share.confirm(d.ask), false); assert.deepEqual(d.sent, []);
});
