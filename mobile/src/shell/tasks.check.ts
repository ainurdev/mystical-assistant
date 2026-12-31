/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/tasks.check.ts
   A project's Rivendell tasks beside a desktop's jobs, over the app's own link, sessions, files and holds: nothing is read
   but by a press, neither panel reads for the other, and agreed words go only into an empty box that is still in front. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addProfiles } from "../../../contract/profiles/mock.ts";
import { addProjects, demoProjects, treeOf } from "../../../contract/projects/mock.ts";
import { addRivendellJobs, demoRivendellJobs } from "../../../contract/rivendellJobs/mock.ts";
import { addTasks, TASK_BRANCH, TASK_CHATS, withTasks } from "../../../contract/rivendellTasks/mock.ts";
import type { Contact } from "../../../shared/deviceRuns/index.ts";
import { createMystical, withholdReceived, type LinkResponse, type NodeLink } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import type { TasksDesk } from "../../../shared/rivendellTasks/index.ts";
import { createSessions } from "../../../shared/sessions/index.ts";
import { createTrays } from "../controls/tray.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { agreedInto, draftInto } from "./docs.ts";
import { createRivendell } from "./rivendell.ts";

const S = IDS.studio, L = IDS.laptop, MAIN = TASK_CHATS.main, turnsOf = () => new Promise((r) => setImmediate(r)), FILE = { name: "a.txt", mime: "text/plain", size: 2, read: async () => "aGk=" };
const memory = () => { const had = new Map<string, string>(); return { async getItem(k: string) { return had.get(k) ?? null; }, async setItem(k: string, v: string) { had.set(k, v); }, async removeItem(k: string) { had.delete(k); }, async getAllKeys() { return [...had.keys()]; } }; };

async function setup() {
  const clock = manualClock(), specs = withTasks(demoDesktops()), places = demoProjects();
  // Laptop has the same chat, under the same id.
  specs.find((d) => d.id === L)!.chats.push(JSON.parse(JSON.stringify(specs.find((d) => d.id === S)!.chats.find((c) => c.chat.id === MAIN)!)));
  const world = createMockWorld(specs, { clock, latencyMs: 0 });
  for (const n of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[n]; world.desktop(IDS[n]).openCode(grant, code, true); world.pairNow(IDS[n], grant); }
  world.desktop(L).setLevel("admin");
  const basket = treeOf("/shop", TASK_BRANCH); places[S]!.repos!["/shop"]!.trees.push(basket); places[S]!.cwd![TASK_CHATS.worktree] = basket.path;
  const projects = addProjects(world, places); addProfiles(world);
  const jobs = addRivendellJobs(world, demoRivendellJobs(), clock), there = addTasks(world), gates: (() => void)[] = [];
  let hold: ((path: string) => boolean) | null = null;
  const slow: NodeLink = { async request(r): Promise<LinkResponse> { const got = await world.link.request(r); if (hold?.(r.path)) await new Promise<void>((ok) => { gates.push(ok); }); return got; } };
  const link = ruleless(pinWorktrees(withholdReceived(quietLink(slow))).link), base = createMystical({ link, pairing: world.pairing });
  const contacts = new Map<string, Contact>(), none: Contact = { desktop: null, problem: null, readAt: null };
  const hub = createRivendell({ link, over: (l, id) => createMystical({ link: l, pairing: world.pairing }).desktop(id), contact: (id) => contacts.get(id) ?? none });
  const read = async (id: string) => { const got = await base.desktop(id).connect(); contacts.set(id, { desktop: got.ok ? got.value : contacts.get(id)?.desktop ?? null, problem: got.ok ? null : got.problem, readAt: 1 }); hub.saw(id); };
  await read(S); await read(L);
  // As TasksTab joins them.
  const sessions = createSessions({ app: base, storage: memory(), clock: { now: clock.now, sleep: () => new Promise(() => {}) } }), trays = createTrays(), s = await sessions.session(S, MAIN); await s.open();
  const at = { front: true, held: null as string | null }, draft = agreedInto(draftInto(s, () => trays.of(S, MAIN).get()), { still: () => at.front && hub.tasks.state(S) === "open", held: () => at.held });
  const asked = () => world.traffic.map((r) => `${r.nodeId === S ? "S" : "L"} ${r.path.replace("/node/api/", "").split("?")[0]!}`);
  return { world, projects, jobs, there: there.get(S)!, hub, read, s, trays, at, draft, asked, gates, hold: (f: typeof hold) => { hold = f; } };
}
type Kit = Awaited<ReturnType<typeof setup>>;
async function listed(k: Kit, chat: string = MAIN, id: string = S): Promise<TasksDesk> { const d = k.hub.tasks.book.open(id, chat); await d.find(); assert.ok(d.get().place, JSON.stringify(d.get().problem)); await d.agree(d.get().place!); return d; }
async function reviewed(k: Kit, chat: string = MAIN) { const d = await listed(k, chat); d.openTask("c-work|t-12"); await d.readDetail(); const r = await d.review(); assert.ok(r.ok, JSON.stringify(r)); return { d, r: d.get().review! }; }
const box = (k: Kit) => k.s.getSnapshot().draft;
const waits = async (k: Kit) => { while (!k.gates.length) await turnsOf(); };

test("neither panel reads for the other, and tasks are asked for only by a press", async () => {
  const k = await setup(), n = k.asked().length, d = k.hub.tasks.book.open(S, MAIN);
  await k.hub.jobs.on(S).read(); await k.hub.jobs.on(S).read(); await k.read(S);
  assert.ok(k.asked().slice(n).every((p) => !/rivendell\/task/.test(p))); assert.deepEqual(k.there.asked, []); assert.equal(d.get().place, null);
  let m = k.asked().length; await d.find(); assert.deepEqual(k.there.asked, [], "the place asks Rivendell nothing"); await d.agree(d.get().place!); d.openTask("c-work|t-12"); await d.readDetail(); await d.review();
  assert.ok(d.get().review); const mine = k.asked().slice(m); assert.ok(!mine.some((p) => /rivendell\/queue|running/.test(p)), mine.join());
  assert.equal(mine.filter((p) => p === "S rivendell/tasks").length, 2, "one for each press"); m = k.asked().length;
  await new Promise((r) => setTimeout(r, 20)); k.hub.tasks.book.suspend(); await k.read(S); assert.deepEqual(k.asked().slice(m), ["S /node/info"], "leaving and coming back ask nothing");
  assert.deepEqual([k.there.writes, k.jobs.get(S)!.asked], [[], []]);
});

test("agreed words go into the empty box of that chat, under a key of their own, and nothing is sent", async () => {
  const k = await setup(), { d, r } = await reviewed(k), had = box(k).key, runs = () => k.world.traffic.filter((x) => x.method === "POST" && !/session\/settings$/.test(x.path)).length, sent = runs();
  const got = await d.confirm(r, k.draft); assert.ok(got.ok, JSON.stringify(got));
  assert.equal(box(k).text, r.text); assert.notEqual(box(k).key, had); assert.equal(runs(), sent);
  assert.ok(!(await d.confirm(r, k.draft)).ok, "and once"); assert.deepEqual(k.there.writes, []);
});

test("words, a file, a hold, another chat or a changed task, mode, checkout or link put nothing in", async () => {
  for (const what of ["words", "file", "held", "elsewhere", "task", "mode", "moved", "link"] as const) {
    const k = await setup(), { d, r } = await reviewed(k), n = k.there.asked.length;
    if (what === "words") k.s.setDraft("mine"); if (what === "held") k.at.held = "Its agent is being changed."; if (what === "elsewhere") k.at.front = false;
    if (what === "file") await k.trays.add(S, MAIN, [FILE]);
    if (what === "task") k.there.task("t-12").name = "Another name"; if (what === "mode") k.world.desktop(S)["chats"].get(MAIN)!.chat.permission_mode = "bypassPermissions";
    if (what === "moved") k.projects.get(S)!.moveChat(MAIN, treeOf("/shop", "wt/checkout").path); if (what === "link") k.there.boards["sample/shop"] = { projects: [], tasks: [] };
    const was = box(k), got = await d.confirm(r, k.draft); assert.ok(!got.ok, what); assert.deepEqual(box(k), was, what);
    if (what === "link") {
      assert.ok(k.there.asked.slice(n).some((x) => x.includes("other/bank")), "the desktop did fetch them"); assert.doesNotMatch(JSON.stringify(d.get()), /BANK|another project|bank/i);
      assert.equal(d.get().agreed, false); const m = k.asked().length; await d.refresh(); await d.review(); assert.equal(k.asked().length, m, "its yes is over");
    }
  }
});

test("leaving, a switched chat and lost access in the middle of a confirm put nothing in and ask no more", async () => {
  for (const what of ["background", "closed", "switched", "lowered", "removed", "another machine"] as const) for (const route of ["rivendell/tasks", "session/settings"]) {
    const k = await setup(), { d, r } = await reviewed(k), say = `${what} at ${route}`; k.hold((p) => p.includes(route)); const going = d.confirm(r, k.draft); await waits(k); k.hold(null);
    if (what === "background") k.hub.tasks.book.suspend(); if (what === "closed") d.close(); if (what === "switched") k.at.front = false;
    if (what === "lowered") k.world.desktop(S).setLevel("work"); if (what === "removed") k.world.desktop(S).removeDevice(); if (what === "another machine") k.world.impostors.add(S);
    if (!["background", "closed", "switched"].includes(what)) await k.read(S);
    const n = k.asked().length; k.gates.forEach((g) => g()); assert.ok(!(await going).ok, say); assert.equal(box(k).text, "", say);
    if (what !== "switched") assert.equal(k.asked().length, n, `${say}: ${k.asked().slice(n).join()}`);
  }
});

test("lost access shuts tasks at once and through silence, and jobs only as far as they need it; a press opens each again", async () => {
  for (const what of ["lowered", "removed", "another machine"] as const) {
    const k = await setup(), d = await listed(k), other = await listed(k, MAIN, L), sd = k.world.desktop(S); assert.ok(d.get().listed && other.get().listed);
    if (what === "lowered") sd.setLevel("work"); else if (what === "removed") sd.removeDevice(); else k.world.impostors.add(S);
    // The tasks hear it before any list does.
    await d.refresh(); assert.equal(k.hub.tasks.state(S), "shut", what); assert.deepEqual([d.get().listed, d.get().place], [null, null], what);
    assert.equal(k.hub.jobs.state(S), what === "lowered" ? "open" : "shut", what);
    await k.read(S); if (what === "lowered") { assert.equal(k.hub.jobs.state(S), "ask", "less to see there is another view"); assert.match((k.hub.tasks.gate("Studio", S) as { why: string }).why, /need full access/); }
    k.world.impostors.delete(S); k.world.down.add("lan"); await k.read(S); assert.equal(k.hub.tasks.state(S), "shut", `${what}, silent`);
    const n = k.asked().length; await d.find(); assert.equal(k.asked().length, n, what); k.world.down.delete("lan");
    if (what === "removed") k.world.pairNow(S, DEMO_PAIRING.studio.grant); else sd.setLevel("admin");
    await k.read(S); assert.deepEqual([k.hub.tasks.state(S), k.hub.jobs.state(S)], ["ask", "ask"], what);
    const m = k.asked().length; await d.find(); assert.equal(k.asked().length, m, "not before a press"); assert.ok(k.hub.tasks.enter(S)); assert.equal(k.asked().length, m);
    assert.equal(k.hub.jobs.state(S), "ask", "each has its own"); assert.ok(k.hub.jobs.enter(S)); await listed(k); assert.ok((await k.hub.jobs.on(S).read()).ok);
    assert.ok(other.get().listed, "the other desktop's stay");
    k.hub.forget(S); assert.equal(other.get().listed !== null, true);
  }
});

test("the shop's mock checkout holds the branch, and a chat no board links shows nothing of others", async () => {
  const k = await setup(), w = k.hub.tasks.book.open(S, TASK_CHATS.worktree); await w.find(); assert.equal(w.get().place?.chatBranch, TASK_BRANCH); await w.checkBranch(); assert.ok(w.get().branch);
  const u = await listed(k, TASK_CHATS.unlinked); assert.deepEqual([u.get().listed, u.get().agreed, u.get().problem?.kind], [null, false, "no_list"]); assert.doesNotMatch(JSON.stringify(u.get()), /bank/i);
});

test("the app joins them so: one book, its own tab, and every way out ends the visit", () => {
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8"), tab = readFileSync(new URL("./RivendellPanels.tsx", import.meta.url), "utf8");
  for (const x of [/state === "background"\) rivendell\.tasks\.book\.suspend\(\)/, /last\.detail === TASKS_TAB && !last\.sheets\.length && AppState\.currentState === "active"/, /on=\{nav\.state\.detail === TASKS_TAB && !nav\.state\.sheets\.length\}/,
    /nodeId === at\.ref\.machine && tasksHere\(nodeId, at\.ref\.id\) && rivendell\.tasks\.state\(nodeId\) === "open"\) nav\.openChat\(\{ machine: nodeId, id: chatId \}\)/]) assert.match(app, x);
  assert.match(tab, /still: \(\) => here\(\) && tasks\.state\(nodeId\) === "open", held: \(\) => controls\.blocked\(nodeId, id\)/);
  assert.doesNotMatch(app + tab, /\.agree\(|\.checkBranch\(|\.refresh\(\)\.then|book\.(find|refresh)/, "only the panel's own buttons ask");
});
