/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/bell.check.ts
   The one bell over the app's own link, beside the automations' settings on the same route: exactly the reviewed numbers
   leave, once, for one desktop, and what any part of the app hears of a lost access takes the notices away. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { addAutomations, demoAutomations } from "../../../contract/automations/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addReceived, TEAM_CHAT } from "../../../contract/mock/received.ts";
import { addDeviceRuns, RUNS } from "../../../contract/deviceRuns/mock.ts";
import { addNotices, HIDDEN } from "../../../contract/notices/mock.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { createAutomationsClient } from "../../../shared/automations/index.ts";
import { withholdReceived } from "../../../shared/node/index.ts";
import { createNoticesBook, type NoticeProblem, type Plan } from "../../../shared/notices/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { quietLink, ruleless } from "../data/quiet.ts";

const S = IDS.studio, L = IDS.laptop, YES = { confirmed: true } as const, UNREAD = [20, 18, 17, 16, 15, 11];
async function setup() {
  const clock = manualClock(), specs = demoDesktops(); addReceived(specs.find((d) => d.id === S)!);
  const world = createMockWorld(specs, { clock, latencyMs: 0 });
  for (const n of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[n]; world.desktop(IDS[n]).openCode(grant, code, true); world.pairNow(IDS[n], grant); }
  world.desktop(L).setLevel("admin");
  addProjects(world, demoProjects()); addDeviceRuns(world, clock);
  const autos = addAutomations(world, demoAutomations(), clock), bells = addNotices(world, clock, { team: TEAM_CHAT, hosted: RUNS.done });
  const link = ruleless(pinWorktrees(withholdReceived(quietLink(world.link))).link), book = createNoticesBook(link, clock.now), sends = createAutomationsClient(link, S);
  await book.open(S); await book.open(L);
  const posts = () => world.traffic.filter((r) => r.method === "POST");
  return { clock, world, book, sends, posts, bell: bells.get(S)!, other: bells.get(L)!, autos: autos.get(S)! };
}
const review = async (k: Awaited<ReturnType<typeof setup>>, id: string = S): Promise<Plan> => { const got = await k.book.review(id); assert.ok(got.ok, got.ok ? "" : got.problem.kind); return got.value; };
const row = (k: Awaited<ReturnType<typeof setup>>, n: number, id: string = S) => k.book.get(id).feed!.rows.find((r) => r.id === n)!;

test("the numbers that were looked at leave once, for that desktop; what came later and the same numbers elsewhere stay new", async () => {
  const k = await setup(), p = await review(k);
  assert.deepEqual(k.posts(), [], "looking, and looking closer, mark nothing");
  const later = k.bell.add("done", IDS.editorChat, k.clock.now() / 1000), a = await k.book.send(p, YES)!;
  assert.equal(a.phase, "done"); assert.equal(k.book.send(p, YES), null);
  assert.deepEqual(k.posts().map((r) => [r.nodeId, r.path, r.body]), [[S, "/node/api/notices", { op: "read", ids: UNREAD }]]);
  assert.deepEqual([k.bell.rows.find((r) => r.id === later)!.read, k.other.rows.find((r) => r.id === 20)!.read, k.bell.rows.find((r) => r.id === 19)!.read], [false, false, false]);
});

test("a lost reply is looked for and never sent again", async () => {
  const k = await setup(), p = await review(k); k.world.lose("reply", (r) => r.method === "POST");
  assert.equal((await k.book.send(p, YES)!).phase, "unsure");
  assert.equal(k.book.send(p, YES), null); assert.equal((await k.book.review(S)).ok, false);
  await k.book.look(S); await k.book.open(S);
  const a = k.book.act(S)!; assert.equal(a.phase === "unsure" && a.left, 0); assert.equal(k.posts().length, 1);
});

test("the settings beside it are on the same route: they mark nothing, bring no notice along, and the bell changes none", async () => {
  const k = await setup(), before = JSON.stringify(k.autos.prefs), s = await k.sends.sends();
  assert.ok(s.ok); assert.ok(!JSON.stringify(s.value).includes(HIDDEN));
  assert.equal((await k.sends.setPref({ what: "quiet", from: false, to: true })).ok, true);
  assert.deepEqual(k.bell.rows.filter((r) => r.read).map((r) => r.id), [14, 12]);
  assert.equal((await k.sends.setPref({ what: "quiet", from: true, to: false })).ok, true);
  await k.book.send(await review(k), YES); assert.equal(JSON.stringify(k.autos.prefs), before);
});

test("a chat of a teammate and a run for one, as Studio lists them, don't open; an ordinary one opens on its own desktop", async () => {
  const k = await setup();
  for (const n of [17, 16]) assert.deepEqual(await k.book.visit(S, row(k, n)), { why: "read_only" }, String(n));
  assert.deepEqual(await k.book.visit(S, row(k, 20)), { chat: { machine: S, id: IDS.longChat, project: "/shop" } });
  assert.deepEqual(await k.book.visit(L, row(k, 20, L)), { why: "gone" }, "the same number and chat id at Laptop, which hasn't that chat");
});

test("what another part of the app heard shuts it: rows, a review and a press go, nothing leaves, and only numbers of an open request stay", async () => {
  for (const problem of [{ kind: "access" }, { kind: "wrong_machine" }, { kind: "address" }, { kind: "refused", why: "unpaired" }, { kind: "not_paired" }].map((x) => ({ message: "", ...x }) as NoticeProblem)) {
    const k = await setup(), p = await review(k), going = k.book.send(p, YES)!, press = k.book.visit(S, row(k, 20)), late = k.book.open(S);
    k.book.shut(S, problem);
    assert.equal((await going).phase, "failed"); assert.equal(await press, null); await late;
    assert.deepEqual([k.book.get(S).feed, k.book.get(S).problem!.kind, k.posts().length, k.book.count([S]).known], [null, problem.kind, 0, false], problem.kind);
    assert.ok(k.book.get(L).feed, "another desktop's stays");
    const n = k.book.version(); k.book.shut(S, problem); assert.equal(k.book.version(), n, "said again, it changes nothing");
    await k.book.open(S); assert.ok(k.book.get(S).feed, "back once it may be read again");
  }
  const k = await setup(), p = await review(k); k.world.lose("reply", (r) => r.method === "POST"); await k.book.send(p, YES);
  k.book.shut(S, { kind: "wrong_machine", message: "" }); k.book.shut(S, { kind: "unreachable", message: "" });
  assert.deepEqual(k.book.act(S), { phase: "unsure", nodeId: S, ids: UNREAD, looking: false, left: null }); assert.equal((await k.book.review(S)).ok, false);
  k.book.shut("nobody", { kind: "access", message: "" }); assert.equal(k.book.get("nobody").problem, null);
});

test("the app has one bell: one book over the guarded link, told of every loss, and no other code there reads or marks notices", () => {
  const src = new URL("../", import.meta.url), app = readFileSync(new URL("shell/App.tsx", src), "utf8");
  assert.equal(app.match(/createNoticesBook\(link\)/g)!.length, 1);
  for (const x of [/if \(bar\) notices\.shut\(id, bar\)/, /if \(id === null\) notices\.forgetAll\(\); else notices\.forget\(id\)/, /state === "background"\) notices\.rest\(\)/, /onBell=\{\(\) => \{ if \(!last\.sheets\.length\) nav\.openSheet/, /onPress=\{\(\) => \{ if \(!last\.sheets\.length\) open\(\)/, /last\.sheets\.at\(-1\)\?\.k === "notifications" && !barred\(c\.machine\)/]) assert.match(app, x);
  const files = [...readdirSync(new URL("automations/", src)).map((f) => new URL(`automations/${f}`, src)), ...readdirSync(new URL("../../shared/automations/", src)).map((f) => new URL(`../../shared/automations/${f}`, src))];
  for (const f of files) assert.doesNotMatch(readFileSync(f, "utf8"), /markRead|op: "read"|\.notices\(/, f.pathname);
});

test("both recordings of reading and marking are in contract/, each with its own method", () => {
  for (const name of ["automations", "notices"]) {
    const { answers } = JSON.parse(readFileSync(new URL(`../../../contract/${name}/answers.json`, import.meta.url), "utf8")) as { answers: { method: string; path: string; status: number }[] };
    assert.deepEqual([...new Set(answers.filter((a) => a.path === "/node/api/notices" && a.status === 200).map((a) => a.method))].sort(), ["GET", "POST"], name);
  }
});
