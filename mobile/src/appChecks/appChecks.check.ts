/* npm run check, in mobile/. The self-check over contract/'s pretend desktops: what it may say, and what it may not. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../../../contract/mock/index.ts";
import { createMystical, type LinkResponse, type NodeLink } from "../../../shared/node/index.ts";
import { createAppChecks } from "./book.ts";
import { desktopReport, FRESH_MS, lanNow, phoneNet, phoneReport, type Here, type Paired } from "./report.ts";

const { studio, laptop, attic } = IDS, T = 1_800_000_000_000;
const STUDIO: Paired = { id: studio, name: "Studio", via: "lan" }, LAPTOP: Paired = { id: laptop, name: "Laptop", via: "tailscale" }, ATTIC: Paired = { id: attic, name: "Attic server", via: "cloudflare" };

function phone(change: (link: NodeLink) => NodeLink = (l) => l) {
  const world = createMockWorld(demoDesktops(), { latencyMs: 0 }), time = { now: T };
  for (const n of ["studio", "laptop", "attic"] as const) world.pairNow(IDS[n], DEMO_PAIRING[n].grant);
  const checks = createAppChecks(() => time.now), app = createMystical({ link: checks.watch(change(world.link)), pairing: world.pairing });
  const tell = (m: Paired, here: Partial<Here> = {}) => desktopReport(m, checks.get()[m.id], { now: time.now, net: "wifi", system: "android", ...here });
  const fact = (m: Paired, name: RegExp, here?: Partial<Here>) => tell(m, here).facts.find((f) => name.test(f.name))!;
  return { world, time, checks, app, tell, fact, again: (id: string) => checks.check(id, app.desktop(id)), sent: () => world.traffic.map((r) => [r.nodeId, r.method, r.path]) };
}
/** Every answer waits until the test lets it go. */
function held() {
  const open: { path: string; ok: (r: LinkResponse) => void; fail: (e: unknown) => void }[] = [], checks = createAppChecks(() => T);
  const link = checks.watch({ request: (r) => new Promise((ok, fail) => { open.push({ path: r.path, ok, fail }); }) });
  return { checks, open, ask: (path = "/node/info", id = studio) => link.request({ nodeId: id, method: "GET", path }).catch(() => {}) };
}
const info = (level: string, id = studio): LinkResponse => ({ status: 200, body: { id, name: "Studio", level, network: "lan", addresses: { lan: "192.168.7.7" } } });
const lost = (code: string) => Object.assign(new Error("no way to 192.168.7.7"), { code });

test("it hears the app's own reads, sends nothing itself, and a tap asks one desktop two reads", async () => {
  const { app, tell, fact, again, sent } = phone();
  assert.deepEqual([tell(STUDIO).line, fact(STUDIO, /^This phone/).value, sent()], ["Not checked yet", "Not known yet", []]);
  await app.desktop(studio).connect();
  assert.deepEqual([tell(STUDIO).line, tell(LAPTOP).line], ["Answers", "Not checked yet"]);
  await again(laptop);
  assert.deepEqual(sent(), [[studio, "GET", "/node/info"], [laptop, "GET", "/node/info"], [laptop, "GET", "/node/api/projects"]]);
  assert.equal(tell(LAPTOP).line, "Works");
  assert.deepEqual([fact(LAPTOP, /^Version/).value, fact(STUDIO, /^This phone may/).value, fact(STUDIO, /^Mystical on/).value], ["It doesn't say", "Everything there", "Not known yet"]);
});

test("what was true gets old: with time, without a network, and after silence", async () => {
  const { world, time, tell, fact, again } = phone();
  await again(studio);
  assert.match(tell(STUDIO, { net: "off" }).line, /offline/);
  assert.match(fact(STUDIO, /^Version/, { net: "off" }).sub!, /^Last known/);
  time.now += FRESH_MS;
  assert.deepEqual([tell(STUDIO).tone, tell(STUDIO).line], ["quiet", "Last answered less than a minute ago"]);
  world.down.add("lan"); time.now += 240_000;
  await again(studio);
  assert.equal(tell(STUDIO).line, "Can't reach it");
  assert.match(tell(STUDIO).words.body, /can't tell which/);
  assert.match(fact(STUDIO, /^This phone could/).sub!, /^Last known, 4 min ago/);
  assert.match(tell(STUDIO, { net: "mobile" }).words.steps![0]!, /mobile data/);
  assert.ok(!tell(STUDIO).words.steps!.some((s) => /iPhone/.test(s)) && tell(STUDIO, { system: "ios" }).words.steps!.some((s) => /Local Network/.test(s)));
  assert.ok(tell(STUDIO).words.steps!.some((s) => /^If this phone's settings list a local network permission/.test(s)), "on Android it depends on the build and the version");
  time.now -= 3_600_000;
  assert.equal(tell(STUDIO).tone, "quiet", "a clock that was set back makes nothing current");
});

test("each cause a desktop shows is told apart, and one desktop's stays its own", async () => {
  const { world, app, tell, fact, again } = phone();
  for (const id of [studio, laptop, attic]) await again(id);
  world.impostors.add(attic); world.desktop(laptop).setLevel("run"); world.desktop(studio).removeDevice();
  for (const id of [studio, laptop, attic]) await again(id);
  assert.deepEqual([STUDIO, LAPTOP, ATTIC].map((m) => tell(m).line), ["Pair it again", "Works", "Needs a look"]);
  assert.match(tell(STUDIO).words.title, /removed this phone/);
  assert.equal(fact(STUDIO, /^This phone/).value, "Ended with the pairing", "nothing of an ended pairing is shown");
  assert.match(tell(ATTIC).words.title, /Another machine/);
  assert.match(fact(LAPTOP, /^This phone may/).value, /^Start chats/, "the access it has now");
  // Any signed request may be the one that learns it.
  world.desktop(laptop).setNetwork("cloudflare");
  await app.desktop(laptop).projects();
  assert.match(tell(LAPTOP).words.title, /doesn't let this phone in over Tailscale/);
});

test("a desktop whose dashboard is down isn't 'works', and its error text is kept nowhere", async () => {
  let reply: LinkResponse | null = { status: 502, body: { error: "this node's dashboard isn't answering: [Errno 111] 10.1.2.3 token=abc" } };
  const { checks, tell, again } = phone((l) => ({ request: async (r) => (reply && r.path !== "/node/info" ? reply : l.request(r)) }));
  await again(studio);
  assert.deepEqual([tell(STUDIO).line, tell(STUDIO).tone], ["Answers, but isn't ready", "warn"]);
  assert.match(tell(STUDIO).words.body, /may still be starting, or it may have stopped/);
  assert.doesNotMatch(JSON.stringify([checks.get(), tell(STUDIO)]), /Errno|10\.1|token|192\.168|studio\.local/i);
  for (const r of [{ status: 500, body: { error: "x" } }, { status: 200, body: { projects: "no" } }]) { reply = r; await again(studio); assert.match(tell(STUDIO).words.body, /with an error/); }
  reply = null;
  await again(studio);
  assert.equal(tell(STUDIO).line, "Works");
});

test("an answer that can't be read isn't an answer, and a version is shown only if it looks like one", async () => {
  let body: unknown;
  const { tell, fact, again } = phone(() => ({ request: async (r) => ({ status: 200, body: r.path === "/node/info" ? body : { projects: [] } }) }));
  for (body of [null, [], "x", { id: studio }, { id: studio, level: "owner" }]) { await again(studio); assert.match(tell(STUDIO).words.title, /can't read it/); }
  body = { ...(info("run").body as object), version: "desk.example.com", features: ["run_key", "made-up", 7], protocol_min: 1 };
  await again(studio);
  assert.equal(fact(STUDIO, /^Version/).value, "It doesn't say");
  assert.match(fact(STUDIO, /^Supports/).sub!, /Knows a message it already got$/);
  body = { ...(info("run").body as object), version: "1.4.2", protocol_min: 9 };
  await again(studio);
  assert.deepEqual([fact(STUDIO, /^Version/).value, tell(STUDIO).line], ["1.4.2", "Update this app"]);
  body = { id: studio, name: "Studio", level: "run" };
  await again(studio);
  assert.match(fact(STUDIO, /^Supports/).sub!, /Update Mystical there/, "an older desktop");
});

test("late, ended and self-made answers count for nothing", async () => {
  const { checks, open, ask } = held(), said = () => checks.get()[studio]?.said?.value.level, link = () => checks.get()[studio]?.link?.value;
  const all = [ask(), ask()];
  open[1]!.ok(info("run")); await all[1];
  open[0]!.ok(info("admin")); await all[0];
  assert.equal(said(), "run", "the newer question's answer stands");
  const before = ask(); checks.cut(); open[2]!.fail(lost("no_reply")); await before;
  assert.equal(link(), "ok", "the app closed that one itself");
  const old = ask(); checks.clear(studio); open[3]!.ok(info("admin")); await old;
  assert.equal(checks.get()[studio], undefined, "an answer to the pairing before");
  const every = ask(undefined, laptop); checks.clear(null); open[4]!.ok(info("admin", laptop)); await every;
  assert.deepEqual(checks.get(), {});
  const slow = ask("/node/api/sessions/abc"); open[5]!.fail(lost("no_reply")); await slow;
  assert.equal(link(), undefined, "one slow route isn't a desktop that's away");
  const away = ask("/node/api/sessions/abc"); open[6]!.fail(lost("not_sent")); await away;
  assert.deepEqual(link(), { kind: "unreachable" });
});

test("a second tap asks nothing more, and a failure in a wrapped request still reaches who asked", async () => {
  const { checks, open } = held(), link = checks.watch({ request: () => Promise.reject(lost("not_sent")) });
  let asked = 0;
  const desktop = { connect: () => { asked++; return new Promise<never>(() => {}); }, projects: () => Promise.reject(new Error("never")) };
  void checks.check(studio, desktop); void checks.check(studio, desktop);
  assert.deepEqual([asked, checks.get()[studio]?.asking, open.length], [1, true, 0]);
  await assert.rejects(link.request({ nodeId: laptop, method: "POST", path: "/node/api/run" }), { code: "not_sent" });
});

test("this phone: what it can't know, it says so", async () => {
  const { checks, time, again } = phone(), o = { version: "0.1.0", vault: "ok", paired: 1, lan: false, net: "wifi", system: "ios" } as const;
  const value = (name: string, more: object = {}) => phoneReport({ ...o, ...more }).find((f) => f.name === name)!.value;
  assert.deepEqual([value("Permissions"), value("Permissions", { lan: true }), value("Permissions", { system: "android" })], ["Local network: not known", "Local network works", "Local network: not known"]);
  assert.deepEqual([value("App version", { version: null }), value("Saved pairings", { vault: "broken" }), value("Saved pairings", { paired: null })], ["Not known", "Can't be opened", "Reading…"]);
  assert.deepEqual([{}, { type: "UNKNOWN", isConnected: false }, { type: "NONE" }, { type: "CELLULAR", isConnected: true }].map(phoneNet), [null, null, "off", "mobile"]);
  await again(laptop);
  assert.equal(lanNow([STUDIO, LAPTOP], checks.get(), { now: time.now, net: "wifi" }), false, "Tailscale says nothing of the local network");
  await again(studio);
  assert.deepEqual([time.now, time.now + FRESH_MS].map((now) => lanNow([STUDIO, LAPTOP], checks.get(), { now, net: "wifi" })), [true, false]);
});
