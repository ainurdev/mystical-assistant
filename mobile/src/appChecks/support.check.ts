/* npm run check, in mobile/. The support summary: only its own words get in, and only what was reviewed goes out, once.
   Everything here is invented and `send` is a list. contract/appChecks/support.check.ts has it in the drawn app. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Evidence } from "./book.ts";
import { FRESH_MS, type Paired } from "./report.ts";
import { createSupportShare, SETTLE_MS, supportSummary, type Known, type Summary } from "./support.ts";

const T = 1_800_000_000_000, SECRET = "zq-secret";
const ONE: Paired = { id: `id-${SECRET}`, name: `Kim's desk ${SECRET}`, via: "lan" }, TWO: Paired = { id: "two", name: "Attic", via: "cloudflare" };
const good = (more: object = {}): Evidence => ({
  link: { value: "ok", at: T, turn: 1 }, service: { value: "runs", at: T, turn: 2 },
  said: { at: T, turn: 1, value: { level: "work", version: "192.168.7", features: ["gzip"], perDevice: true, appTooOld: false, ...more } },
});
const known = (more: Partial<Known> = {}): Known => ({ now: T, net: "wifi", system: "android", version: "0.1.0", vault: "ok", paired: 1, machines: [ONE], all: { [ONE.id]: good() }, ...more });
const lines = (more?: Partial<Known>) => supportSummary(known(more)).text.split("\n");

test("the whole text of a desktop that works", () => {
  assert.deepEqual(lines(), ["Mystical app, support summary", "App version: 0.1.0", "Phone: Android", "Network: Wi-Fi", "Saved pairings: can be opened", "Local network permission: works", "Paired desktops: 1",
    "Desktop 1, status: works", "Desktop 1, connects over: local network", "Desktop 1, chats, last known: running", "Desktop 1, access, last known: all chats, files, Git and terminals", "Desktop 1, connection setting, last known: one for each device"]);
});

test("nothing that isn't on a list gets in, wherever it stands", () => {
  const wild = SECRET as never, link = (value: unknown) => ({ [ONE.id]: { link: { value, at: T, turn: 1 } } as Evidence });
  const all = { [ONE.id]: { ...good({ version: `1.4.2-${SECRET}`, features: [SECRET], perDevice: SECRET, token: SECRET }), service: { value: wild, at: T, turn: 2 }, error: SECRET } as Evidence };
  const texts = [known({ all, version: `0.1.0-${SECRET}`, net: wild, system: wild, vault: wild, paired: wild, machines: [{ ...ONE, via: wild, address: SECRET } as Paired] }),
    known({ all: link({ kind: SECRET, message: SECRET }) }), known({ all: link({ kind: "refused", why: SECRET, message: SECRET }) }), known({ all: link({ kind: "constructor" }) }), known({ version: "192.168.7.7" })].map((k) => supportSummary(k).text);
  for (const t of texts) assert.doesNotMatch(t, /secret|Kim|desk |192\.168|1\.4\.2|18000|undefined|function/i);
  assert.match(texts[0]!, /^App version: not known\nPhone: not known\nNetwork: not known\nSaved pairings: not known\nLocal network permission: not known\nPaired desktops: not known$/m);
  for (const t of texts.slice(1, 4)) assert.match(t, /^Desktop 1, status: not known$/m);
});

test("offline, old, missing and refused each have their own words, and no time", () => {
  const status = (more: Partial<Known>) => lines(more).find((l) => l.includes("status"))!.replace("Desktop 1, status: ", "");
  const trouble = (value: object, at = T) => ({ all: { [ONE.id]: { link: { value, at, turn: 1 } } as Evidence } });
  assert.deepEqual([status({ net: "off" }), status({ now: T + FRESH_MS }), status({ all: {} }), status(trouble({ kind: "refused", why: "unpaired" })), status(trouble({ kind: "refused", why: "clock" })), status(trouble({ kind: "unreachable" })), status(trouble({ kind: "unreachable" }, T - FRESH_MS)), status(trouble({ kind: "desktop" }))],
    ["not known, this phone is offline", "answered earlier, not known now", "not checked since the app started", "removed this phone", "the two clocks are too far apart", "can't be reached", "failed earlier, not known now", "gave an answer this app can't use"]);
  assert.deepEqual(lines({ version: null, net: null, paired: null, machines: [] }).slice(1), ["App version: not known", "Phone: Android", "Network: not known", "Saved pairings: can be opened", "Local network permission: not known", "Paired desktops: not known"]);
  assert.ok(lines({ vault: "broken", paired: 0, machines: [] }).includes("Paired desktops: not known"), "a store that can't be opened isn't an empty one");
});

function sharing(answer: () => unknown = () => ({ action: "dismissedAction" })) {
  const sent: string[] = [], time = { now: T }, share = createSupportShare((t) => { sent.push(t); return answer(); }, () => time.now);
  const open = (s: Summary = supportSummary(known())) => { share.open(s); time.now += SETTLE_MS; };
  return { sent, time, share, open, tick: () => new Promise((ok) => { setTimeout(ok, 2); }) };
}

test("the reviewed text goes once, on its own press, and nothing is said of who got it", async () => {
  const { sent, share, open, tick } = sharing(), now = supportSummary(known());
  assert.equal(share.confirm(now), false, "no review, no share");
  share.open(now);
  assert.equal(share.confirm(now), false, "the second half of a double tap");
  assert.ok(share.get().review);
  open(now);
  assert.deepEqual([share.confirm(now), share.confirm(now)], [true, false]);
  assert.deepEqual(sent, [now.text]);
  await tick();
  assert.deepEqual(share.get(), { review: null, told: "opened" }, "closing the choices reads the same as using them");
  open(now); share.close();
  assert.deepEqual([share.confirm(now), sent.length, share.get().told], [false, 1, null]);
});

test("another state, access or desktop closes the review, before the press and at it", () => {
  const { sent, share, open } = sharing(), was = supportSummary(known());
  const others = [known({ all: { [ONE.id]: good({ level: "run" }) } }), known({ all: {} }), known({ machines: [ONE, TWO], paired: 2 }), known({ machines: [{ ...ONE, id: "new" }], all: { new: good() } }), known({ vault: "broken" })].map(supportSummary);
  assert.equal(others[3]!.text, was.text, "it reads the same and is another desktop");
  for (const o of others) {
    open(was); assert.equal(share.confirm(o), false); assert.deepEqual(share.get(), { review: null, told: "changed" });
    open(was); share.update(was); assert.ok(share.get().review); share.update(o); assert.equal(share.get().told, "changed");
  }
  open(was); share.left();
  assert.deepEqual([share.get().told, share.confirm(was), sent], ["left", false, []]);
});

test("a phone that can't share says so, and a late answer doesn't touch a page that moved on", async () => {
  for (const answer of [() => { throw new Error(SECRET); }, () => Promise.reject(new Error(SECRET))]) {
    const { share, open, tick } = sharing(answer), now = supportSummary(known());
    open(now); share.confirm(now); await tick();
    assert.deepEqual(share.get(), { review: null, told: "failed" });
  }
  let late = () => {};
  const { share, open, tick } = sharing(() => new Promise<void>((ok) => { late = ok; })), now = supportSummary(known());
  open(now); share.confirm(now); await tick(); open(now); late(); await tick();
  assert.deepEqual(share.get(), { review: now, told: null });
});
