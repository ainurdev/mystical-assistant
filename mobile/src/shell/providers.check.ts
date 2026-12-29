/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/providers.check.ts
   Provider accounts over the app's own guarded link, and what ends when the lists hear that this phone is shut out. What
   the client itself refuses is contract/providers/providers.check.ts. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addProviders } from "../../../contract/providers/mock.ts";
import { createMystical, withholdReceived, type NodeLink } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createProvidersBook, type Plan, type ProvidersResult } from "../../../shared/providers/index.ts";
import { createDesktops } from "../data/desktops.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { watchStanding } from "./standing.ts";

const S = IDS.studio, L = IDS.laptop, YES = { confirmed: true, account: true } as const;

async function setup() {
  const clock = manualClock(), world = createMockWorld(demoDesktops(), { clock, latencyMs: 0 });
  for (const name of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[name]; world.desktop(IDS[name]).openCode(grant, code, true); world.pairNow(IDS[name], grant); }
  world.desktop(L).setLevel("admin");
  const there = addProviders(world), had = new Map<string, string>();
  const storage = { getItem: async (k: string) => had.get(k) ?? null, setItem: async (k: string, v: string) => void had.set(k, v), removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
  /** Runs once, when an answer to such a request comes in. */
  const at: { path: RegExp; go: () => void }[] = [];
  const pins = pinWorktrees(withholdReceived(quietLink(world.link)), storage), guarded = ruleless(pins.link);
  const link: NodeLink = { ...guarded, async request(r) { const got = await guarded.request(r), i = at.findIndex((x) => x.path.test(`${r.method} ${r.path}`)); if (i >= 0) at.splice(i, 1)[0]!.go(); return got; } };
  const app = createMystical({ link, pairing: world.pairing }), desktops = createDesktops(app, storage, { link, clock: { now: clock.now, sleep: () => new Promise<void>(() => {}) } });
  const book = createProvidersBook(link, clock.now);
  watchStanding(desktops, (id, problem) => book.deny(id, problem));
  await desktops.refresh();
  const opened = async (id: string) => { book.allow(id); await book.open(id); assert.ok(book.get(id).board); };
  const councils = () => world.traffic.filter((r) => r.path.includes("council")).length, posts = () => world.traffic.filter((r) => r.method === "POST").length;
  return { world, there, had, at, link, desktops, book, opened, councils, posts, studio: world.desktop(S), cut: () => book.deny(S, { kind: "access", message: "less" }) };
}
const val = (r: ProvidersResult<Plan>): Plan => { assert.ok(r.ok, JSON.stringify(r)); return r.value; };
const off = (k: Awaited<ReturnType<typeof setup>>, id = S) => k.book.prepare(id, { slot: 2, on: false }).then(val);

test("it goes through the app's own link: asked first, one change, on the one desktop, and nothing is kept on the phone", async () => {
  const k = await setup();
  await k.book.open(S);
  assert.deepEqual([k.book.get(S).problem?.kind, k.councils()], ["ask", 0]);
  await k.opened(S); await k.opened(L);
  const plan = await off(k), keys = [...k.had.keys()];
  const [first, second] = [k.book.send(plan, YES), k.book.send(plan, YES)];
  assert.equal(second, null, "a second tap");
  assert.equal((await first)!.phase, "done");
  assert.deepEqual([k.there.get(S)!.changes, k.there.get(L)!.changes, k.posts()], [[{ slot: 2, on: false }], [], 1]);
  assert.deepEqual([...k.had.keys()], keys);
  assert.ok(!k.world.traffic.some((r) => r.method === "GET" && /accounts/.test(r.path)));
});

test("what the lists hear takes the accounts, the yes to read them and every review away, through silence, until a press", async () => {
  for (const [why, end, undo] of [
    ["wrong_machine", (k) => k.world.impostors.add(S), (k) => k.world.impostors.delete(S)],
    ["access", (k) => k.studio.setLevel("work"), (k) => k.studio.setLevel("admin")],
  ] as [string, (k: Awaited<ReturnType<typeof setup>>) => void, (k: Awaited<ReturnType<typeof setup>>) => void][]) {
    const k = await setup(), now = () => k.book.get(S);
    await k.opened(S); await k.opened(L);
    const plan = await off(k);
    end(k); await k.desktops.refresh();
    const is = [null, why, false];
    assert.deepEqual([now().board, now().problem?.kind, now().allowed], is);
    for (const w of ["lan", "tailscale", "cloudflare"] as const) k.world.down.add(w);
    await k.desktops.refresh();
    assert.deepEqual([now().board, now().problem?.kind, now().allowed], is, `${why}: silence says nothing new`);
    k.world.down.clear(); undo(k);
    const read = k.councils();
    await k.desktops.refresh();
    assert.deepEqual([now().board, k.councils()], [null, read], `${why}: given back, nothing is read by itself`);
    await k.book.open(S);
    assert.deepEqual([now().problem?.kind, k.councils()], ["ask", read], `${why}: and a press asks first`);
    await k.opened(S);
    assert.equal(k.book.send(plan, YES), null, `${why}: a review from before`);
    assert.equal(k.posts(), 0);
    assert.ok(k.book.get(L).board, "the other desktop's stay");
  }
});

test("shut out while something is on its way: a read brings nothing back, a change that wasn't sent stays here, and one that was is not known", async () => {
  const k = await setup(), COUNCIL = /council/;
  k.book.allow(S); k.at.push({ path: COUNCIL, go: k.cut });
  await k.book.open(S);
  assert.deepEqual([k.book.get(S).board, k.book.get(S).problem?.kind], [null, "access"]);

  await k.opened(S); k.at.push({ path: COUNCIL, go: k.cut });
  const r = await k.book.prepare(S, { slot: 2, on: true }), asked = k.councils();      // it is on already: "changed" would read again
  assert.ok(!r.ok && r.problem.kind === "access");
  assert.deepEqual([k.book.get(S).board, k.councils()], [null, asked]);

  await k.opened(S);
  const unsent = await off(k); k.at.push({ path: COUNCIL, go: k.cut });
  const a = await k.book.send(unsent, YES)!;
  assert.ok(a.phase === "failed" && a.problem.kind === "access"); assert.equal(k.posts(), 0);
  k.book.settle(S);

  await k.opened(S);
  const plan = await off(k); k.at.push({ path: /^POST/, go: k.cut });
  assert.equal((await k.book.send(plan, YES)!).phase, "unsure");
  assert.deepEqual([k.posts(), k.book.get(S).board, k.book.get(S).problem?.kind], [1, null, "access"]);
  await k.opened(S);
  const again = await k.book.prepare(S, { slot: 4, on: false });
  assert.ok(!again.ok && again.problem.kind === "conflict", "it holds the next one until a person looks");
  await k.book.look(S);
  const seen = k.book.act(S);
  assert.ok(seen?.phase === "unsure" && seen.fate === "as_asked"); assert.equal(k.posts(), 1);
});

test("through the guard: nothing leaves for one yes, a changed desktop, the first login, or somebody else's request", async () => {
  const k = await setup();
  await k.opened(S);
  for (const yes of [{ confirmed: true }, { account: true }, {}]) { const a = await k.book.send(await off(k), yes as unknown as typeof YES)!; assert.equal(a.phase, "failed"); k.book.settle(S); }
  const moved = await off(k);
  k.there.get(S)!.login(4).label = "guest";
  assert.equal((await k.book.send(moved, YES)!).phase, "failed"); k.book.settle(S);
  assert.ok(!(await k.book.prepare(S, { slot: 1, on: false })).ok);
  // The body of a review that nobody said yes to, and one that already went.
  const ask = (b: object) => k.link.request({ nodeId: S, method: "POST", path: "/node/api/accounts", body: b });
  await assert.rejects(ask((await off(k)).body), { code: "not_sent" });
  assert.equal(k.posts(), 0);
  const good = await off(k);
  k.world.lose("reply");
  assert.equal((await k.book.send(good, YES)!).phase, "unsure");
  await assert.rejects(ask(good.body), { code: "not_sent" });
  await assert.rejects(k.link.request({ nodeId: S, method: "GET", path: "/node/api/accounts" }), { code: "not_sent" });
  assert.equal(k.posts(), 1, "one write, and no second after its answer was lost");
});

test("a failure nobody expected, with text in it: nothing of the text stays, and nothing is sent again", async () => {
  const k = await setup(), handle = k.studio.handle.bind(k.studio), TEXT = "ValueError: INVENTED-MARKER lee@home.invalid";
  await k.opened(S);
  const plan = await off(k);
  k.studio.handle = (f, m, p, b) => (m === "POST" ? { status: 500, body: { error: TEXT } } : handle(f, m, p, b));
  const a = await k.book.send(plan, YES)!;
  assert.equal(a.phase, "unsure"); assert.equal(k.posts(), 1);
  k.studio.handle = (f, m, p, b) => (p.includes("council") ? { status: 500, body: { error: TEXT } } : handle(f, m, p, b));
  await k.book.look(S); await k.book.open(S);
  assert.doesNotMatch(JSON.stringify([a, k.book.act(S), k.book.get(S), [...k.had]]), /INVENTED-MARKER|home\.invalid/);
  assert.equal(k.posts(), 1);
});

test("a lost answer that was looked at stays not known after a lockout, and what the look found goes", async () => {
  const k = await setup();
  await k.opened(S);
  const plan = await off(k);
  k.world.lose("reply");
  assert.equal((await k.book.send(plan, YES)!).phase, "unsure");
  await k.book.look(S);
  k.cut();
  const a = k.book.act(S);
  assert.ok(a?.phase === "unsure" && a.fate === null && !a.looking);
  assert.equal(k.posts(), 1);
  k.book.forget(S);
  assert.equal(k.book.act(S), null, "unpaired: nothing of it is kept");
});
