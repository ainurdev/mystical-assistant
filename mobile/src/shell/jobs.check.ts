/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/jobs.check.ts
   A desktop's Rivendell jobs over the app's own link: read only, one desktop at a time, and shut for good by a lost
   access until that desktop lets the phone in again and a person asks. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../../../contract/mock/index.ts";
import { addProfiles } from "../../../contract/profiles/mock.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { addRivendellJobs, demoRivendellJobs, JOBS } from "../../../contract/rivendellJobs/mock.ts";
import type { Contact } from "../../../shared/deviceRuns/index.ts";
import { createMystical, withholdReceived, type LinkResponse, type NodeLink } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { evidenceWords, kindName } from "../../../shared/rivendellJobs/index.ts";
import { createRivendell } from "./rivendell.ts";

const S = IDS.studio, L = IDS.laptop, turnsOf = () => new Promise((r) => setImmediate(r));
async function setup() {
  const world = createMockWorld(demoDesktops(), { latencyMs: 0 });
  for (const n of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[n]; world.desktop(IDS[n]).openCode(grant, code, true); world.pairNow(IDS[n], grant); }
  addProjects(world, demoProjects()); addProfiles(world);
  // The same jobs, with the same chat ids, on both.
  const jobs = addRivendellJobs(world, { [S]: demoRivendellJobs()[S]!, [L]: demoRivendellJobs()[S]! }), gates: (() => void)[] = [];
  let hold: ((path: string) => boolean) | null = null;
  const slow: NodeLink = { async request(r): Promise<LinkResponse> { const got = await world.link.request(r); if (hold?.(r.path)) await new Promise<void>((ok) => { gates.push(ok); }); return got; } };
  const link = ruleless(pinWorktrees(withholdReceived(quietLink(slow))).link), base = createMystical({ link, pairing: world.pairing });
  const contacts = new Map<string, Contact>(), none: Contact = { desktop: null, problem: null, readAt: null }, lost: string[] = [];
  const hub = createRivendell({ link, over: (l, id) => createMystical({ link: l, pairing: world.pairing }).desktop(id), contact: (id) => contacts.get(id) ?? none, onLost: (id) => { lost.push(id); } });
  /** What App.tsx does whenever its lists heard something. */
  const read = async (id: string) => { const got = await base.desktop(id).connect(); contacts.set(id, { desktop: got.ok ? got.value : contacts.get(id)?.desktop ?? null, problem: got.ok ? null : got.problem, readAt: 1 }); hub.saw(id); };
  const board = async (id: string = S) => { const r = await hub.jobs.on(id).read(); assert.ok(r.ok, r.ok ? "" : r.problem.message); return r.value; };
  return { world, jobs, hub, read, board, lost, gates, asked: () => world.traffic.map((r) => `${r.method} ${r.path}`), hold: (f: typeof hold) => { hold = f; } };
}
type Kit = Awaited<ReturnType<typeof setup>>;
const refused = async (k: Kit, id: string = S) => { const n = k.asked().length, r = await k.hub.jobs.on(id).read(); assert.ok(!r.ok); assert.equal(k.asked().length, n, "nothing left"); };

test("the inbox reads over the app's own link, sends no answer to a job, and leads to a chat of that desktop alone", async () => {
  const k = await setup(); await refused(k); assert.equal(k.hub.jobs.state(S), "new", "nothing before the desktop is known");
  await k.read(S); await k.read(L); const n = k.asked().length, b = await k.board();
  assert.deepEqual(k.asked().slice(n).map((p) => p.split("?")[0]).sort(), ["GET /node/api/rivendell/queue", "GET /node/api/running", "GET /node/api/sessions", "GET /node/info"]);
  assert.ok(b.queue === "read" && b.jobs.length > 5);
  const mine = b.jobs.find((j) => j.chatId === JOBS.sent)!, theirs = (await k.board(L)).jobs.find((j) => j.chatId === JOBS.sent)!;
  assert.deepEqual([mine.nodeId, theirs.nodeId], [S, L]);
  const to = await k.hub.jobs.on(S).check(mine); assert.deepEqual(to.ok && to.value, { nodeId: S, chatId: JOBS.sent });
  assert.ok(!(await k.hub.jobs.on(L).check(mine)).ok, "another desktop's job with the same ids");
  k.jobs.get(S)!.refile(JOBS.sent, { request: "another" }); const not = await k.hub.jobs.on(S).check(mine); assert.equal(!not.ok && not.problem.kind, "conflict");
  assert.ok((await k.hub.jobs.on(L).check(theirs)).ok, "and the other one's still is");
  assert.deepEqual([k.jobs.get(S)!.asked, k.asked().filter((p) => p.startsWith("POST"))], [[], []]);
});

test("pictures and recordings of a job are only spoken of, and none is asked for", async () => {
  const k = await setup(); await k.read(S); const b = await k.board(), of = (id: string) => b.jobs.find((j) => j.chatId === id)!, film = of(JOBS.open), built = of(JOBS.person);
  assert.deepEqual([kindName(film.kind), evidenceWords(film)], ["Video", "This app doesn't load recordings or pictures from them."]);
  assert.match(evidenceWords(built)!, /on the pull request and the task\. This app doesn't load them/);
  assert.ok(k.asked().every((p) => /^GET \/node\/(info|api\/(sessions|running|rivendell\/queue))(\?|$)/.test(p)), k.asked().join());
});

test("less access is another view: Work shows only jobs with a chat after a press, Run shows none", async () => {
  const k = await setup(); await k.read(S); await k.read(L); assert.equal((await k.board(L)).queue, "access", "Laptop is on Work");
  assert.equal(k.asked().some((p) => /queue|running/.test(p)), false);
  await k.board(); k.world.desktop(S).setLevel("work");
  // The panel's own reading hears it first.
  assert.ok(!(await k.hub.jobs.on(S).read()).ok); assert.deepEqual([k.hub.jobs.state(S), k.lost], ["ask", [S]]); await refused(k);
  await k.read(S); assert.equal(k.hub.jobs.state(S), "ask"); assert.equal(k.hub.jobs.enter(S), true);
  const b = await k.board(); assert.ok(b.queue === "access" && b.jobs.every((j) => j.chatId));
  k.world.desktop(S).setLevel("run"); await k.read(S); const g = k.hub.jobs.gate("Studio", S);
  assert.ok(g.state === "shut" && /may not/.test(g.why)); await refused(k);
  k.world.desktop(S).setLevel("admin"); await k.read(S); assert.equal(k.hub.jobs.state(S), "ask"); await refused(k);
});

test("a lost access stays lost through silence, drops what is on its way, and needs a press once it is back", async () => {
  for (const by of ["the lists", "the panel"] as const) for (const what of ["lowered", "removed", "another machine"] as const) {
    const k = await setup(), d = k.world.desktop(S), say = `${what}, heard by ${by}`; await k.read(S); await k.read(L); await k.board();
    k.world.down.add("lan"); await k.read(S); assert.equal(k.hub.jobs.state(S), "open", "silence alone shuts nothing"); k.world.down.delete("lan"); await k.read(S);
    k.hold((p) => p.endsWith("rivendell/queue")); const late = k.hub.jobs.on(S).read(); while (!k.gates.length) await turnsOf(); k.hold(null);
    if (what === "lowered") d.setLevel("run"); else if (what === "removed") d.removeDevice(); else k.world.impostors.add(S);
    if (by === "the lists") await k.read(S); else { assert.ok(!(await k.hub.jobs.on(S).read()).ok); assert.deepEqual(k.lost, [S], say); }
    assert.equal(k.hub.jobs.state(S), "shut", say);
    const n = k.asked().length; k.gates.forEach((g) => g()); assert.ok(!(await late).ok, say); assert.equal(k.asked().length, n, `${say}: the late one asks no further`);
    k.world.impostors.delete(S); k.world.down.add("lan"); await k.read(S); assert.equal(k.hub.jobs.state(S), "shut", say); assert.equal(k.hub.jobs.enter(S), false); await refused(k);
    k.world.down.delete("lan"); if (what === "removed") k.world.pairNow(S, DEMO_PAIRING.studio.grant); else d.setLevel("admin");
    await k.read(S); assert.equal(k.hub.jobs.state(S), "ask", say); await refused(k);
    assert.equal(k.hub.jobs.enter(S), true); await k.board(); await k.board(L);
  }
});

test("an answer from before a lost access counts for nothing, also when a person has asked anew since", async () => {
  const k = await setup(), d = k.world.desktop(S); await k.read(S);
  k.hold((p) => p.endsWith("rivendell/queue")); const late = k.hub.jobs.on(S).read(); while (!k.gates.length) await turnsOf(); k.hold(null);
  d.setLevel("run"); await k.read(S); d.setLevel("admin"); await k.read(S); assert.ok(k.hub.jobs.enter(S)); await k.board();
  const n = k.asked().length; k.gates.forEach((g) => g()); assert.ok(!(await late).ok); assert.equal(k.asked().length, n, "it goes no further");
});

test("a client from before an unpairing reads nothing, also after a new pairing", async () => {
  const k = await setup(); await k.read(S); const old = k.hub.jobs.on(S); await old.read(); k.hub.forget(S); await k.read(S);
  const n = k.asked().length; assert.ok(!(await old.read()).ok); assert.equal(k.asked().length, n); assert.notEqual(k.hub.jobs.on(S), old); await k.board();
});

test("the app makes it once, tells it what the lists hear, and opens a chat only from a sheet that is still open", () => {
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  assert.equal(app.match(/createRivendell\(/g)!.length, 1);
  for (const x of [/createRivendell\(\{ link,/, /rivendell\.saw\(id\)/, /rivendell\.forget\(x\)/, /nodeId === m\.id && top\?\.k === "jobs" && top\.id === m\.id && rivendell\.jobs\.state\(m\.id\) === "open"\) nav\.openChat\(\{ machine: nodeId, id: chatId \}\)/]) assert.match(app, x);
});
