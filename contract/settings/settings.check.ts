/**
 * node --test contract/settings/settings.check.ts
 *
 * answers.json is the independent side: contract/settings/real_answers.py got it from the real
 * handlers. The client is played against it and the mock is held to it. The rest is behaviour,
 * by an id each (S01…) for the report.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import type { LinkRequest, NodeLink } from "../../shared/node/index.ts";
import * as s from "../../shared/settings/index.ts";
import { createDemoWorld, IDS, manualClock } from "../mock/index.ts";
import { addSettings, createSettingsDemo } from "./mock.ts";

interface Said { name: string; level: string; method: string; path: string; sent?: any; status: number; body: Record<string, any>; starts_tickets: number }
const kept = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[]; envsettings_tells: Record<string, Record<string, boolean>> };
const said = (name: string): Said => { const a = kept.answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };
const val = <T>(r: s.SettingsResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: { ok: boolean; problem?: { kind: string } }) => (r.ok ? "ok" : r.problem!.kind);
const A = "a".repeat(32), YES = { confirmed: true } as const;
/** What the phone could ask for until now. The types no longer have it. */
const gitChange = (from: string, to: string | null) => ({ what: "git", from, to }) as never as s.Change;
const START: s.Hours = { from: "22:00", to: "09:00", needs: true };

/** A desktop that answers with what the real one said: reads by path, the write by name. */
function played(write: string, reads: string = "admin") {
  const sent: LinkRequest[] = [];
  const link: NodeLink = { async request(r) {
    sent.push(r);
    if (r.path === "/node/info") return { status: 200, body: { id: A, name: "Real", level: "admin" } };
    const a = r.method === "POST" ? said(write) : said(`${r.path.replace("/node/api/", "")} at ${reads}`);
    return { status: a.status, body: a.body };
  } };
  return { c: s.createSettingsClient(link, A), sent };
}
function demo() {
  const clock = manualClock(), { world, settings } = createSettingsDemo({ clock, latencyMs: 0, paired: ["studio", "laptop", "attic", "tower"] });
  const book = s.createSettingsBook(world.link, clock.now), id = IDS.studio;
  const posts = () => world.traffic.filter((r) => r.method === "POST").length;
  const plan = async (c: s.Change, of: string = id) => val(await book.prepare(of, c));
  return { clock, world, book, id, posts, plan, studio: settings.get(id)!, laptop: settings.get(IDS.laptop)!, tower: settings.get(IDS.tower)!, settings };
}
const title = (from: boolean): s.Change => ({ what: "extra", key: "title", from, to: !from });

// ── Against the desktop's own answers ────────────────────────────────────────

test("S01 the client reads what the real desktop answers", async () => {
  const b = val(await played("").c.open()), p = b.parts;
  assert.deepEqual(val(p.notify), { quietOn: false, hours: START, awayMin: 5 });
  assert.deepEqual(val(p.git), { level: "ask", picked: false });
  assert.deepEqual(val(p.savers).map((x) => [x.key, x.mode, x.trial]), [["subagent_effort", "off", null], ["trim_tests", "off", null]]);
  assert.equal(b.experimental, false);
  const extras = val(p.extras);
  // Every switch the desktop has is one this app has words for, or one of its flows. And the defaults the words give are the real ones.
  assert.deepEqual(extras.map((x) => x.key).sort(), Object.keys(s.EXTRAS).sort());
  for (const x of extras) assert.equal(x.on, s.EXTRAS[x.key]!.first, x.key);
  assert.equal(extras.length + s.FLOW_SWITCHES.size, said("aifeatures at admin").body.features.length);
  assert.equal(s.EXTRA_GROUPS.flatMap(([g]) => s.extrasIn(extras, g)).length, extras.length); assert.equal(s.extrasIn(extras, null).length, 0);
  assert.deepEqual(Object.keys(s.SAVERS), val(p.savers).map((x) => x.key));
});

test("S02 each write is the real route's, and its answer is read back", async () => {
  const away: s.Change = { what: "away", from: 5, to: 20 };
  const cases: [string, s.Change, s.Yes][] = [
    ["hours", { what: "hours", from: START, to: { from: "23:00", to: "06:30", needs: false } }, YES], ["away", away, YES],
    ["switch on", title(false), YES], ["saver on trial", { what: "saver", key: "trim_tests", from: "off", to: "trial" }, YES],
  ];
  for (const [name, change, yes] of cases) {
    const { c, sent } = played(name), done = val(await c.commit(val(await c.prepare(change)), yes)), out = sent.filter((r) => r.method === "POST");
    assert.equal(done.kept, true, name); assert.equal(out.length, 1);
    assert.deepEqual([out[0]!.path, out[0]!.body], [said(name).path, said(name).sent], name);
  }
  // A value it drops comes back with a 200 and the old value: that isn't "done".
  const { c } = played("away it can't use"), p = val(await c.prepare({ what: "away", from: 5, to: 30 }));
  assert.equal(val(await c.commit(p, YES)).kept, false);
});

test("S03 levels, refusals and quiet drops: the mock answers as the real desktop did", async () => {
  const world = createDemoWorld({ clock: manualClock(), latencyMs: 0, paired: ["studio"] }), d = world.desktop(IDS.studio);
  addSettings(world, {}); d.experimental = false;
  const shape = (x: any): any => (Array.isArray(x) ? (x.length ? [shape(x[0])] : []) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, shape(x[k])])) : typeof x);
  for (const a of kept.answers.filter((x) => x.name !== "git from a guest")) {
    d.setLevel(a.level as "admin");
    const got = await world.link.request({ nodeId: IDS.studio, method: a.method as "GET", path: a.path, ...(a.sent ? { body: a.sent } : {}) }), b = got.body as any;
    if (a.name === "a route it doesn't have") { assert.equal(a.status, 404); continue; }
    assert.equal(got.status, a.status, a.name);
    if (a.status !== 200) continue;
    if (a.method === "POST" && !a.name.startsWith("no")) for (const k of ["prefs", "machine", "level", "source"]) if (k in a.body) { const { events: _, ...rest } = Object(b[k]); assert.deepEqual(typeof b[k] === "object" && b[k] ? rest : b[k], a.body[k], `${a.name}: ${k}`); }
    if (b.features) assert.deepEqual(b.features, a.body.features, a.name);
    if (b.savers) assert.deepEqual(b.savers.map((x: any) => [x.key, x.mode, x.target]), a.body.savers.map((x: any) => [x.key, x.mode, x.target]), a.name);
    if (a.path.endsWith("git-level")) assert.deepEqual(shape(b), shape(a.body), a.name);
  }
  assert.equal(said("git from a guest").status, 403);
});

test("S04 why some settings stay on the desktop", () => {
  // The System settings put the ends of both tokens in every answer. The phone never asks for them.
  assert.deepEqual(kept.envsettings_tells, { GET: { bot_token_end: true, dashboard_token_end: true }, POST: { bot_token_end: true, dashboard_token_end: true } });
  assert.equal(said("a flow switch on").starts_tickets, 1, "a flow switch starts waiting work");
  assert.ok(kept.answers.filter((a) => a.name !== "a flow switch on").every((a) => a.starts_tickets === 0));
  assert.deepEqual(s.SETTINGS_ROUTES.filter((r) => r.method === "POST").map((r) => r.path).sort(), ["aifeatures", "notices", "savers"]);
  assert.deepEqual(s.SETTINGS_ROUTES.map((r) => String(Object.values(r).join(" "))).filter((r) => /envsettings|accounts|flowsettings/.test(r)), []);
});

// ── What may never happen ────────────────────────────────────────────────────

test("S05 opening only reads, and only these routes", async () => {
  const d = demo();
  await d.book.open(d.id);
  assert.deepEqual([...new Set(d.world.traffic.map((r) => `${r.method} ${r.path}`))].sort(), ["aifeatures", "experimental", "git-level", "notices", "savers"].map((x) => `GET /node/api/${x}`).concat("GET /node/info").sort());
});

test("S06 no yes, no send; a plan works once, and for one desktop", async () => {
  const d = demo(), c = s.createSettingsClient(d.world.link, d.id), p = val(await c.prepare(title(true)));
  assert.equal(kind(await c.commit(p, {} as never)), "invalid"); assert.equal(d.posts(), 0);
  val(await c.commit(p, YES)); assert.equal(kind(await c.commit(p, YES)), "invalid"); assert.equal(d.posts(), 1);
  const next = val(await c.prepare({ what: "away", from: 5, to: 6 }));
  const other = s.createSettingsClient(d.world.link, IDS.laptop);
  assert.equal(kind(await other.commit(next, YES)), "invalid", "a plan is for one desktop");
});

test("S07 only the one setting goes out; the others stay as somebody else left them", async () => {
  const d = demo(); await d.book.open(d.id);
  const p = await d.plan({ what: "hours", from: { from: "22:30", to: "07:30", needs: true }, to: { from: "21:00", to: "07:30", needs: true } });
  d.studio.away = 44; d.studio.quiet.on = false;       // somebody at the desktop
  const a = await d.book.send(p, YES);
  assert.equal(a!.phase, "done"); assert.deepEqual([d.studio.away, d.studio.quiet.on, d.studio.quiet.from], [44, false, "21:00"]);
  assert.equal(val(d.book.get(d.id).board!.parts.notify).awayMin, 44, "and the page shows theirs");
});

test("S08 changed there meanwhile: nothing is sent, before the review and after it", async () => {
  const d = demo(); await d.book.open(d.id);
  assert.equal(kind(await d.book.prepare(d.id, title(false))), "changed");
  const p = await d.plan(title(true));
  d.studio.on.set("title", false);
  const a = await d.book.send(p, YES);
  assert.ok(a?.phase === "failed" && a.problem.kind === "changed"); assert.equal(d.posts(), 0);
  await new Promise((r) => setTimeout(r));
  assert.equal(val(d.book.get(d.id).board!.parts.extras).find((x) => x.key === "title")!.on, false, "read again");
});

test("S09 access taken, another machine, unpaired: checked again before the send, and the page empties", async () => {
  for (const [what, want] of [["level", "access"], ["impostor", "wrong_machine"], ["removed", "refused"]] as const) {
    const d = demo(); await d.book.open(d.id); const p = await d.plan(title(true));
    if (what === "level") d.world.desktop(d.id).setLevel("work"); else if (what === "impostor") d.world.impostors.add(d.id); else d.world.desktop(d.id).removeDevice();
    const a = await d.book.send(p, YES);
    assert.ok(a?.phase === "failed", what); assert.equal(a.problem.kind, want); assert.equal(d.posts(), 0); assert.equal(d.book.get(d.id).board, null, what);
  }
});

test("S10 a lost answer: unsure, sent once, blocked until a person settles it", async () => {
  for (const [loss, fate, now] of [["reply", "as_asked", false], ["request", "as_before", true]] as const) {
    const d = demo(); await d.book.open(d.id); const p = await d.plan(title(true));
    d.world.lose(loss);
    assert.equal((await d.book.send(p, YES))!.phase, "unsure"); assert.equal(d.studio.on.get("title"), now);
    assert.equal(kind(await d.book.prepare(d.id, title(true))), "conflict"); assert.equal(d.book.send(p, YES), null);
    assert.equal(kind(await d.book.prepare(d.id, { what: "away", from: 5, to: 6 })), "ok", "another setting goes on");
    await d.book.look(d.id, p.target);
    const a = d.book.act(d.id, p.target); assert.ok(a?.phase === "unsure"); assert.equal(a.fate, fate);
    d.world.down.add("lan").add("tailscale").add("cloudflare"); await d.book.look(d.id, p.target);
    const b = d.book.act(d.id, p.target); assert.ok(b?.phase === "unsure" && b.fate === null && b.trouble); assert.match(s.endingOf(b).title, /not known/);
    assert.equal(d.posts(), 1, "looking sends nothing");
    d.book.settle(d.id, p.target); assert.equal(d.book.act(d.id, p.target), null);
  }
});

test("S11 a desktop error or an answer nobody can read after a write isn't a failure", async () => {
  for (const reply of [{ status: 502, body: { error: "x" } }, { status: 200, body: "hello" }, { status: 200, body: {} }]) {
    const link: NodeLink = { async request(r) { return r.path === "/node/info" ? { status: 200, body: { id: A, name: "x", level: "admin" } } : r.method === "POST" ? reply : { status: 200, body: said("aifeatures at admin").body }; } };
    const c = s.createSettingsClient(link, A);
    assert.equal(kind(await c.commit(val(await c.prepare(title(false))), YES)), "uncertain");
  }
});

test("S12 values the desktop would drop or misread never leave", async () => {
  const d = demo(), hours = (to: Partial<s.Hours>): s.Change => ({ what: "hours", from: START, to: { ...START, ...to } });
  const wrong: s.Change[] = [hours({ from: "24:00" }), hours({ to: "7:00" }), hours({ to: "22:00" }), hours({}), ...[0, 121, 2.5, NaN].map((to): s.Change => ({ what: "away", from: 5, to })),
    { what: "extra", key: "title", from: true, to: "false" as never }, ...[...s.FLOW_SWITCHES].map((key): s.Change => ({ what: "extra", key, from: false, to: true })),
    { what: "saver", key: "trim_tests", from: "off", to: "maybe" as never }, { what: "yolo", from: 1, to: 2 } as never, { what: "__proto__", from: 1, to: 2 } as never];
  for (const c of wrong) { assert.ok(s.fault(c), JSON.stringify(c)); assert.equal(kind(await d.book.prepare(d.id, c)), "invalid"); }
  assert.equal(d.world.traffic.length, 0);
});

test("S13 two desktops of one name never mix, and one that is unpaired leaves nothing", async () => {
  const d = demo(); d.world.desktop(IDS.laptop).setLevel("admin"); await Promise.all([d.book.open(d.id), d.book.open(IDS.laptop)]);
  const p = await d.plan(title(true)); await d.book.send(p, YES);
  assert.equal(d.laptop.on.get("title"), false); assert.equal(d.book.acts(IDS.laptop).length, 0);
  assert.equal(val(d.book.get(IDS.laptop).board!.parts.git).level, "commit");
  assert.equal(s.tellApart([{ id: "aaaaaaaa", name: "Studio" }, { id: "bbbbbbbb", name: "studio " }], "bbbbbbbb", "studio"), "studio (bbbbbb)");
  assert.equal(s.tellApart([{ id: "aaaaaaaa", name: "Studio" }], "aaaaaaaa", "Studio"), "Studio");
  const held = await d.plan(title(false)), slow = d.book.open(d.id), before = d.posts();
  d.book.forget(d.id); await slow;
  assert.deepEqual([d.book.get(d.id).board, d.book.acts(d.id).length, d.book.send(held, YES)], [null, 0, null]); assert.equal(d.posts(), before);
  assert.ok(d.book.get(IDS.laptop).board); d.book.forgetAll(); assert.equal(d.book.get(IDS.laptop).board, null);
});

test("S14 an old read never puts an old value back; offline keeps the last one, said as such", async () => {
  const d = demo(), real = d.world.link.request;
  let free = () => {}; const gate = new Promise<void>((r) => { free = r; }); let hold = true;
  const link: NodeLink = { async request(r) { const got = await real.call(d.world.link, r); if (hold && r.path === "/node/api/aifeatures" && r.method === "GET") { hold = false; await gate; } return got; } };
  const book = s.createSettingsBook(link, d.clock.now);
  hold = false; await book.open(d.id);
  assert.equal((await book.send(await d.book.open(d.id).then(() => d.plan(title(true))), YES))!.phase, "failed", "another book's review"); book.settle(d.id, "extra:title");
  const plan = val(await book.prepare(d.id, title(true)));
  hold = true; const slow = book.open(d.id); await new Promise((r) => setTimeout(r));
  assert.equal((await book.send(plan, YES))!.phase, "done"); free(); await slow;
  assert.equal(val(book.get(d.id).board!.parts.extras).find((x) => x.key === "title")!.on, false);
  assert.equal(book.get(d.id).loading, false);
  d.world.down.add("lan").add("tailscale").add("cloudflare"); await book.open(d.id);
  assert.ok(book.get(d.id).board); assert.equal(book.get(d.id).problem!.kind, "unreachable");
});

test("S15 an older or half-broken desktop shows what it has; a switch this app doesn't know is only shown", async () => {
  const d = demo(); await Promise.all([d.book.open(IDS.tower)]);
  const t = d.book.get(IDS.tower); assert.ok(t.board, t.problem?.message);
  assert.deepEqual([kind(t.board.parts.savers), kind(t.board.parts.git), kind(t.board.parts.extras)], ["unavailable", "unavailable", "ok"]);
  d.studio.fails.add("notices"); d.studio.newer.push({ key: "telepathy", label: "TELEPATHY", cost: "?", enabled: false });
  await d.book.open(d.id); const b = d.book.get(d.id).board!;
  assert.equal(kind(b.parts.notify), "desktop"); assert.deepEqual(s.extrasIn(val(b.parts.extras), null).map((x) => x.key), ["telepathy"]);
  assert.equal(kind(await d.book.prepare(d.id, { what: "extra", key: "telepathy", from: false, to: true })), "unavailable");
});

test("S16 the review says where, what, for whom and what it risks", async () => {
  const d = demo();
  const r = s.reviewOf(await d.plan({ what: "away", from: 5, to: 6 })), text = JSON.stringify(r);
  assert.ok(text.includes(d.id.slice(0, 6))); assert.match(text, /only when nobody is at it/);
  const x = s.reviewOf(await d.plan({ what: "extra", key: "explaincmd", from: false, to: true }));
  assert.ok(x.cares.length && x.facts.some(([k]) => k.startsWith("What it costs")));
  assert.match(s.reviewOf(await d.plan({ what: "extra", key: "translate", from: true, to: false })).title, /Translate/);
});

test("S18 quiet hours: the review names the one desktop and its reach, and nothing else on it or beside it moves", async () => {
  const d = demo(); d.world.desktop(IDS.laptop).setLevel("admin");
  const all = () => JSON.parse(JSON.stringify([...d.settings].map(([id, m]) => [id, { quiet: m.quiet, away: m.away, git: m.git, on: [...m.on], savers: [...m.savers] }]))) as [string, any][];
  const hours = (from: s.Hours, to: Partial<s.Hours>): s.Change => ({ what: "hours", from, to: { ...from, ...to } });
  const cases: [string, s.Change, s.Yes, (m: any) => void, object, RegExp][] = [
    [IDS.studio, hours({ from: "22:30", to: "07:30", needs: true }, { from: "21:00" }), YES, (m) => { m.quiet.from = "21:00"; }, { op: "prefs", patch: { quiet: { from: "21:00", to: "07:30", needs: true } } }, /What Studio sends to Telegram, and its own pop-ups/],
    [IDS.laptop, { what: "away", from: 15, to: 30 }, YES, (m) => { m.away = 30; }, { op: "prefs", patch: { away_min: 30 } }, /What Laptop sends to Telegram only when nobody is at it/],
  ];
  for (const [id, change, yes, edit, body, reach] of cases) {
    const want = all(), p = await d.plan(change, id), facts = new Map(s.reviewOf(p).facts);
    assert.equal(facts.get("Desktop"), `${d.world.desktop(id).spec.name} (${id.slice(0, 6)})`); assert.match(facts.get("Holds for")!, reach);
    assert.deepEqual(all(), want, "a review changes nothing");
    assert.equal((await d.book.send(p, yes))!.phase, "done"); edit(want.find(([x]) => x === id)![1]);
    assert.deepEqual(all(), want, "only the one setting, only there");
    const out = d.world.traffic.filter((r) => r.method === "POST").at(-1)!; assert.deepEqual([out.nodeId, out.body], [id, body]);
  }
  // Off there: the review says that new times do nothing yet, and it stays off.
  const off = await d.plan(hours({ from: "22:00", to: "09:00", needs: false }, { to: "08:00" }), IDS.laptop);
  assert.match(s.reviewOf(off).cares.join(), /Quiet hours are off on Laptop.*doesn't turn them on/); await d.book.send(off, YES); assert.equal(d.laptop.quiet.on, false);
  assert.doesNotMatch(s.reviewOf(await d.plan(hours({ from: "21:00", to: "07:30", needs: true }, { to: "08:00" }))).cares.join(), /are off/);
});

test("S18b quiet hours on and off are one setting here: reviewed, sent once with nothing else, and refused when they moved there", async () => {
  const d = demo(), off: s.Change = { what: "quiet", from: true, to: false }, p = await d.plan(off);
  assert.match(JSON.stringify(s.reviewOf(p)), /Change Quiet hours\?.*Studio \(/); const [was] = [JSON.stringify([d.studio.quiet.from, d.studio.quiet.to, d.studio.quiet.needs, d.studio.away])];
  const a = await d.book.send(p, YES); assert.ok(a?.phase === "done" && a.done.kept);
  assert.equal(d.studio.quiet.on, false); assert.equal(JSON.stringify([d.studio.quiet.from, d.studio.quiet.to, d.studio.quiet.needs, d.studio.away]), was);
  assert.deepEqual(d.world.traffic.filter((r) => r.method === "POST").map((r) => r.body), [{ op: "prefs", patch: { quiet: { on: false } } }]);
  assert.equal(kind(await d.book.prepare(d.id, off)), "changed"); assert.equal(s.fault({ what: "quiet", from: true, to: true }), "That is what it is already.");
  const on = await d.plan({ what: "quiet", from: false, to: true }); d.studio.quiet.on = true; d.book.settle(d.id, "quiet");
  await d.book.send(on, YES); assert.equal(d.posts(), 1, "somebody turned them on there meanwhile");
});

test("S19 quiet hours and the minutes changed there meanwhile: nothing is sent, theirs stays, and the page shows it", async () => {
  const H = { from: "22:30", to: "07:30", needs: true };
  const cases: [s.Change, s.Yes, (m: ReturnType<typeof demo>["studio"]) => void, (b: s.Board) => unknown, unknown][] = [
    [{ what: "hours", from: H, to: { ...H, from: "21:00" } }, YES, (m) => { m.quiet.needs = false; }, (b) => val(b.parts.notify).hours, { ...H, needs: false }],
    [{ what: "away", from: 5, to: 30 }, YES, (m) => { m.away = 7; }, (b) => val(b.parts.notify).awayMin, 7],
  ];
  for (const [change, yes, meanwhile, seen, now] of cases) for (const when of ["before the review", "after it"]) {
    const d = demo(); await d.book.open(d.id);
    const p = when === "after it" ? await d.plan(change) : null;
    meanwhile(d.studio); const left = JSON.stringify([d.studio.quiet, d.studio.away, d.studio.git, [...d.studio.on], [...d.studio.savers]]);
    if (p) { const a = await d.book.send(p, yes); assert.ok(a?.phase === "failed" && a.problem.kind === "changed"); assert.equal(s.endingOf(a).title, "Nothing was changed"); }
    else assert.equal(kind(await d.book.prepare(d.id, change)), "changed");
    await new Promise((r) => setTimeout(r));
    assert.equal(d.posts(), 0, when); assert.equal(JSON.stringify([d.studio.quiet, d.studio.away, d.studio.git, [...d.studio.on], [...d.studio.savers]]), left);
    assert.deepEqual(seen(d.book.get(d.id).board!), now, "read again");
  }
});

// ── The desktop's own Git level: shown, never sent ───────────────────────────

test("S20 the desktop's Git level is read and shown, with whom it reaches and why it stays there", async () => {
  const d = demo(); d.world.desktop(IDS.laptop).setLevel("admin"); d.studio.git = "off";
  await Promise.all([d.id, IDS.laptop, IDS.attic].map((id) => d.book.open(id)));
  assert.deepEqual(val(d.book.get(d.id).board!.parts.git), { level: "off", picked: true });
  assert.deepEqual(val(d.book.get(IDS.laptop).board!.parts.git), { level: "commit", picked: true });
  assert.equal(d.book.get(IDS.attic).board, null, "a guest sees none of it");
  const why = s.GIT_WHY.join(" ");
  for (const x of [/stay as they are/, /another machine takes it along with its next turn/, /Butler on that machine.*tasks too, also those somebody set/, /stricter/, /archived/, /become one before its next turn/, /on the desktop has the same effect/]) assert.match(why, x);
  assert.match(s.GIT_LIMITS.join(" "), /Claude's and Codex's.*Never only.*skips those gets through.*isn't a lock/); assert.ok(s.ON_DESKTOP.some(([n]) => n === "Agents and Git"));
  assert.equal(d.posts(), 0);
});

test("S21 no way sends it: not a change, a review put together or kept from before, a book, or another setting's body", async () => {
  const d = demo(), c = s.createSettingsClient(d.world.link, d.id); await d.book.open(d.id);
  for (const to of ["off", "ask", "commit", "push", null]) for (const from of ["ask", "off"]) {
    const change = gitChange(from, to); assert.equal(s.fault(change), s.GIT_STAYS);
    for (const r of [await c.prepare(change), await d.book.prepare(d.id, change)]) { assert.equal(kind(r), "invalid"); assert.ok(!r.ok && s.sayProblem(r.problem, "Studio") === s.GIT_STAYS); }
  }
  // A review as the last version of this app made it, and a real one with another body or change laid over it.
  const old = { change: gitChange("ask", "push"), nodeId: d.id, desktop: "Studio", target: "git", label: "", cost: "", experimental: null, quietOn: null, looser: true, post: { sub: "git-level", body: { scope: "machine", key: null, level: "push" } } } as never as s.Plan;
  const real = await c.prepare({ what: "away", from: 5, to: 6 }).then(val), yes = { confirmed: true, looser: true } as s.Yes;
  for (const p of [old, { ...real, post: old.post }, { ...real, change: old.change }, { ...real }, JSON.parse(JSON.stringify(real)) as s.Plan]) {
    assert.equal(kind(await c.commit(p, yes)), "invalid");
    const a = await d.book.send(p, yes); assert.equal(a!.phase, "failed"); d.book.settle(d.id, p.target);
  }
  assert.equal(kind(await c.look(old)), "invalid");
  for (const f of [() => { (real as any).post = old.post; }, () => { (real.post as any).sub = "git-level"; }, () => { (real.post.body as any).scope = "machine"; }, () => { (real.change as any).what = "git"; }]) assert.throws(f, TypeError);
  assert.equal(d.posts(), 0); assert.equal(d.studio.git, null);
  // The real one still goes, once, and as it was.
  assert.equal(val(await c.commit(real, yes)).kept, true); assert.equal(kind(await c.commit(real, yes)), "invalid");
  assert.deepEqual(d.world.traffic.filter((r) => r.method === "POST").map((r) => [r.path, r.body]), [["/node/api/notices", { op: "prefs", patch: { away_min: 6 } }]]);
});

test("S22 every other setting still changes, on every desktop's Git level, and never moves it", async () => {
  for (const git of [null, "off", "ask", "commit", "push"] as const) {
    const d = demo(); d.studio.git = git; await d.book.open(d.id);
    const H = { from: "22:30", to: "07:30", needs: true };
    for (const c of [{ what: "quiet", from: true, to: false }, { what: "hours", from: H, to: { ...H, needs: false } }, { what: "away", from: 5, to: 9 }, title(true), { what: "saver", key: "subagent_effort", from: "off", to: "on" }] as s.Change[]) {
      const a = await d.book.send(await d.plan(c), YES); assert.ok(a?.phase === "done" && a.done.kept, c.what); d.book.settle(d.id, a.plan.target);
    }
    assert.deepEqual([d.studio.quiet.needs, d.studio.quiet.on, d.studio.away, d.studio.on.get("title"), d.studio.savers.get("subagent_effort"), d.studio.git], [false, false, 9, false, "on", git]);
    assert.deepEqual([...new Set(d.world.traffic.filter((r) => r.method === "POST").map((r) => r.path))].sort(), ["aifeatures", "notices", "savers"].map((x) => `/node/api/${x}`));
  }
});

test("S23 a review ends with the access or the pairing it was made under, also when both come back", async () => {
  const hours: s.Change = { what: "hours", from: { from: "22:30", to: "07:30", needs: true }, to: { from: "21:00", to: "07:30", needs: true } };
  for (const how of ["access taken and given back", "refused and let in again", "another machine for a moment", "paired anew"]) {
    const d = demo(), desk = d.world.desktop(d.id); await d.book.open(d.id); const p = await d.plan(hours);
    if (how === "paired anew") d.book.forget(d.id);
    else {
      const device = desk.device;
      if (how.startsWith("access")) desk.setLevel("work"); else if (how.startsWith("another")) d.world.impostors.add(d.id); else desk.device = null;
      await d.book.open(d.id); assert.equal(d.book.get(d.id).board, null, how);
      if (how.startsWith("access")) desk.setLevel("admin"); else if (how.startsWith("another")) d.world.impostors.delete(d.id); else desk.device = device;
    }
    await d.book.open(d.id); assert.ok(d.book.get(d.id).board, how);
    const a = await d.book.send(p, YES); assert.ok(a?.phase === "failed", how); assert.equal(d.posts(), 0, how); assert.equal(s.endingOf(a).title, "Nothing was changed");
    d.book.settle(d.id, p.target); assert.equal((await d.book.send(await d.plan(hours), YES))!.phase, "done", "a new review goes"); assert.equal(d.posts(), 1);
  }
});

test("S25 shut from outside: the page, its review and late answers go, a sent change stays known, and only a new look brings anything back", async () => {
  for (const problem of [{ kind: "wrong_machine", message: "" }, { kind: "access", message: "" }, { kind: "refused", why: "unpaired", message: "" }, { kind: "address", message: "" }] as s.SettingsProblem[]) {
    const d = demo(); await d.book.open(d.id); const p = await d.plan(title(true));
    await d.book.send(await d.plan({ what: "away", from: 5, to: 6 }), YES);
    const slow = d.book.open(d.id), asked = d.book.prepare(d.id, { what: "saver", key: "subagent_effort", from: "off", to: "on" });
    d.book.deny(d.id, problem);
    const shut = () => { const x = d.book.get(d.id); return [x.board, x.problem, x.loading, d.book.acts(d.id).length]; };
    assert.deepEqual(shut(), [null, problem, false, 0], "what had ended goes too");
    await slow; assert.equal((await asked).ok, false);
    assert.deepEqual(shut(), [null, problem, false, 0], "the read on its way brings nothing back");
    assert.equal((await d.book.send(p, YES))!.phase, "failed"); assert.equal(d.posts(), 1, "nor does the review go");
    await d.book.open(d.id); assert.ok(d.book.get(d.id).board);
  }
  // Shut while the write is out: that it was sent is kept, and what the answer said isn't.
  const d = demo(), real = d.world.link.request;
  const book = s.createSettingsBook({ async request(r) { const got = await real.call(d.world.link, r); if (r.method === "POST") book.deny(d.id, { kind: "wrong_machine", message: "" }); return got; } }, d.clock.now);
  const mine = val(await book.prepare(d.id, title(true)));
  assert.deepEqual(await book.send(mine, YES), { phase: "unsure", plan: mine, looking: false, fate: null, trouble: null });
  assert.equal(book.get(d.id).board, null); assert.equal(kind(await book.prepare(d.id, title(false))), "conflict");
  // Shut before the write: the last read ends it.
  const e = demo(), go = e.world.link.request; let armed = false;
  const other = s.createSettingsBook({ async request(r) { const got = await go.call(e.world.link, r); if (armed && r.path.endsWith("aifeatures")) other.deny(e.id, { kind: "access", message: "" }); return got; } }, e.clock.now);
  const plan = val(await other.prepare(e.id, title(true))); armed = true;
  assert.equal((await other.send(plan, YES))!.phase, "failed"); assert.equal(e.posts(), 0);
  // A desktop nobody looked at has nothing to take, and another one's stays.
  const f = demo(); f.world.desktop(IDS.laptop).setLevel("admin"); await f.book.open(IDS.laptop); f.book.deny(f.id, { kind: "access", message: "" });
  assert.equal(f.book.get(f.id).problem, null); assert.ok(f.book.get(IDS.laptop).board);
});

test("S24 in the source: three routes are written, one place sends, and the Git page has nothing to press", () => {
  const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
  const client = read("shared/settings/client.ts"), page = read("mobile/src/settings/DesktopSettings.tsx");
  assert.deepEqual([...client.matchAll(/return \{ sub: "([a-z-]+)"/g)].map((m) => m[1]), ["notices", "notices", "notices", "aifeatures", "savers"]); assert.equal(client.match(/"POST", /g)!.length, 1);
  const all = ["shared/settings/", "mobile/src/settings/"].flatMap((d) => readdirSync(new URL(`../../${d}`, import.meta.url)).map((f) => read(d + f))).join("\n");
  assert.doesNotMatch(all, /scope: ?"|what: "git"|\blooser\b/); assert.equal(all.match(/link\.request\(/g)!.length, 1);
  const shown = /function GitShown[\s\S]*?\n\}\n/.exec(page)![0];
  assert.doesNotMatch(shown, /onPress|onAsk|PickRow|Button|<Tap/); assert.match(shown, /GIT_WHY/); assert.match(page, /page === "git" && <Of[^\n]*<GitShown now=\{g\} \/>/);
});

test("S17 production code imports nothing of the mock, stores nothing and logs nothing", () => {
  const at = new URL("../../", import.meta.url);
  for (const dir of ["shared/settings/", "mobile/src/settings/"]) for (const f of readdirSync(new URL(dir, at))) {
    const src = readFileSync(new URL(dir + f, at), "utf8");
    assert.doesNotMatch(src, /from "[^"]*contract\/|createSettingsDemo|addSettings|console\.|AsyncStorage|SecureStore|\bfetch\(/, dir + f);
  }
});
