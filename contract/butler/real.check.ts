/**
 * node --test contract/butler/real.check.ts — the phone's Butler against the bridge's own code.
 *
 * real_desktop.py runs the real node port gate, dashboard routes and Butler on invented data,
 * offline. BUTLER_DESKTOP names another checkout to hold the phone against.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { createMystical, type LinkRequest, type NodeLink, type NodePairing } from "../../shared/node/index.ts";
import { createButlers, createButlerClient, createButlerDesk, findButlers, planWord, type ButlerDesk, type Starting, type Task } from "../../shared/butler/index.ts";

const HERE = "5d".repeat(16), PHONE = "f0".repeat(16), OTHER = "0e".repeat(16);
const py = spawn("python3", ["-B", fileURLToPath(new URL("real_desktop.py", import.meta.url)), ...(process.env.BUTLER_DESKTOP ? [process.env.BUTLER_DESKTOP] : [])], { stdio: ["pipe", "pipe", "pipe"] });
let log = "";
py.stderr.on("data", (d) => { log += String(d); });
const waiting: ((r: { ok?: unknown; error?: string }) => void)[] = [];
createInterface({ input: py.stdout }).on("line", (l) => waiting.shift()?.(JSON.parse(l)));
py.on("exit", () => { for (const w of waiting.splice(0)) w({ error: `the desktop ended:\n${log.slice(-3000)}` }); });
after(() => { py.stdin.end(); });
const at = <T = unknown>(what: string, more: object = {}): Promise<T> => new Promise((ok, no) => {
  waiting.push((r) => (r.error ? no(new Error(`${what}: ${r.error}\n${log.slice(-3000)}`)) : ok(r.ok as T)));
  py.stdin.write(`${JSON.stringify({ do: what, ...more })}\n`);
});

function phone() {
  const sent: LinkRequest[] = [];
  let lose: ((r: LinkRequest) => boolean) | null = null;
  const link: NodeLink = { async request(r) {
    sent.push(r);
    const got = await at<{ status: number; body: unknown }>("ask", { method: r.method, path: r.path, body: r.body ?? null });
    if (lose?.(r)) { lose = null; throw Object.assign(new Error("the reply was lost"), { code: "no_reply" }); }
    return got;
  } };
  const app = createMystical({ link, pairing: { self: async () => ({ deviceId: PHONE }) } as unknown as NodePairing });
  const clock = { now: () => Date.now(), sleep: () => new Promise<void>(() => {}) };
  const desk = (chatId: string, madeHere = false) => createButlerDesk({ desktop: app.desktop(HERE), butler: createButlerClient(link, HERE), deviceId: PHONE, chatId, madeHere: () => madeHere, clock });
  return { app, link, clock, desk, writes: () => sent.filter((r) => r.method === "POST").map((r) => r.path.replace("/node/api/", "")), losing: (f: (r: LinkRequest) => boolean) => { lose = f; },
    find: () => findButlers(app.desktop(HERE), createButlerClient(link, HERE)) };
}
const row = (d: ButlerDesk, seq: number): Task => d.getSnapshot().board!.tasks.find((t) => t.seq === seq)!;
const said = (d: ButlerDesk) => d.getSnapshot().notice?.text ?? "";
const TASKS = [{ title: "Publish", brief: "Ship it" }, { title: "Colours", brief: "Pick" }];
const PICK = { questions: [{ question: "Which one?", header: "Colour", multiSelect: false, options: [{ label: "Red", description: "warm" }, { label: "Blue", description: "cool" }] }] };
async function harbor(more: object = {}, tasks: object[] = TASKS) {
  await at("level", { to: "admin" });
  await at("switch", { to: true });
  const id = await at<string>("make", more);
  if (tasks.length) await at("add", { butler_id: id, tasks });
  return id;
}

test("made at the desktop: its requests, tasks and pin are the phone's to handle", async () => {
  const id = await harbor(), p = phone(), d = p.desk(id);
  await at("card", { butler_id: id, seq: 1, rid: "req-1" });
  await at("card", { butler_id: id, seq: 2, rid: "req-2", tool: "AskUserQuestion", input: PICK });
  await d.open();
  assert.deepEqual(d.getSnapshot().access, { read: true, private: true, act: true, answer: true, openTasks: true, why: null });
  await d.openCard(row(d, 1), row(d, 1).cards[0]!);
  const { key } = d.getSnapshot().card!;
  assert.deepEqual(await Promise.all([d.answerPermission(key, "allow"), d.answerPermission(key, "allow")]), [true, false], "a double tap is one answer");
  assert.equal((await at<unknown[]>("taken", { butler_id: id, seq: 1 })).length, 1);
  await d.openCard(row(d, 2), row(d, 2).cards[0]!);
  assert.equal(await d.answerQuestion(d.getSnapshot().card!.key, [{ header: "Colour", labels: [], notes: "Green, like the door" }]), true, "words instead of a choice");
  assert.match(JSON.stringify(await at("taken", { butler_id: id, seq: 2 })), /Green, like the door/);
  assert.deepEqual(p.writes().map((w) => w.replace(/\/.*\//, "/…/")), ["run/…/respond", "run/…/respond"]);

  assert.equal(await d.setPinned(true), true);
  const pins = await p.find();
  assert.ok(pins.state === "listed" && pins.pins.some((x) => x.id === id));
  assert.equal(await d.setPinned(false), true);
  const none = await p.find();
  assert.ok(none.state === "listed" && !none.pins.some((x) => x.id === id));
  assert.equal(d.getSnapshot().board!.tasks.length, 2);
});

test("an answer given there, a request id that came back, and a lost reply: never a second write", async () => {
  const id = await harbor(), p = phone(), d = p.desk(id), card = (rid = "req-1") => at("card", { butler_id: id, seq: 1, rid });
  await card();
  await d.open();
  await d.openCard(row(d, 1), row(d, 1).cards[0]!);
  await at("answer", { butler_id: id, seq: 1, rid: "req-1", behavior: "deny" });
  assert.equal(await d.answerPermission(d.getSnapshot().card!.key, "allow"), false);
  assert.match(said(d), /no longer open/);

  await card("req-2");
  await d.open();
  await d.openCard(row(d, 1), row(d, 1).cards[0]!);
  await at("finish", { butler_id: id, seq: 1, result: "Stopped" });
  await at("again", { butler_id: id, seq: 1 });
  await card("req-2");
  assert.equal(await d.answerPermission(d.getSnapshot().card!.key, "allow"), false);
  assert.deepEqual(p.writes(), []);
  assert.deepEqual(await at("taken", { butler_id: id, seq: 1 }), [], "the new turn's request still waits");

  await d.openCard(row(d, 1), row(d, 1).cards[0]!);
  p.losing((r) => r.path.endsWith("/respond"));
  assert.equal(await d.answerPermission(d.getSnapshot().card!.key, "allow"), false);
  assert.match(said(d), /isn't known/);
  assert.equal(p.writes().length, 1);
  assert.equal((await at<unknown[]>("taken", { butler_id: id, seq: 1 })).length, 1);
});

test("access lowered, taken away or Experimental off under an open request: nothing leaves", async () => {
  for (const [how, to, board] of [["level", "work", true], ["level", "run", false], ["level", null, false], ["switch", false, false]] as const) {
    const id = await harbor(), p = phone(), d = p.desk(id);
    await at("card", { butler_id: id, seq: 1, rid: "req-1" });
    await d.open();
    await d.openCard(row(d, 1), row(d, 1).cards[0]!);
    await at(how, { to });
    assert.equal(await d.answerPermission(d.getSnapshot().card!.key, "allow"), false, `${how} ${to}`);
    assert.deepEqual([!!d.getSnapshot().board, d.getSnapshot().card, p.writes()], [board, null, []], `${how} ${to}`);
  }
  await at("level", { to: "admin" });
  await at("switch", { to: true });
});

test("whose Butler it is decides, not that the board could be read", async () => {
  const seen = async (origin: string | null, level: string, mine = false) => {
    const id = await harbor({ origin }), d = phone().desk(id, mine);
    await at("level", { to: level });
    await d.open();
    const { board, access: a } = d.getSnapshot();
    return [!!board, a.act, a.answer, a.why];
  };
  for (const made of ["dashboard", null, `node:${OTHER}`]) {
    assert.deepEqual(await seen(made, "admin"), [true, true, true, null], `${made} at admin`);
    assert.deepEqual(await seen(made, "work"), [true, false, false, "level"], `${made} at work`);
    assert.equal((await seen(made, "run"))[0], false, `${made} at run`);
  }
  assert.deepEqual(await seen(`node:${PHONE}`, "work", true), [true, true, false, null]);
  assert.deepEqual(await seen(`node:${PHONE}`, "run", true), [true, true, false, null]);
});

test("its turns run on another machine: not started yet isn't stepped down, and its first turn doesn't lose the board", async () => {
  const id = await harbor({ far: true }, []), p = phone(), d = p.desk(id);
  await d.open();
  const { board, access } = d.getSnapshot();
  assert.deepEqual([board!.butler.former, board!.butler.unstarted, access.act], [false, true, true]);
  assert.match(board!.note, /starts on its machine/);
  await d.load("recs");
  assert.deepEqual(d.getSnapshot().recs.problem, { kind: "unavailable", why: "not_started", message: "It starts on its machine with your first message." });

  const far = await at<string>("begin", { butler_id: id });
  await at("add", { butler_id: far, tasks: TASKS });
  await at("card", { butler_id: far, seq: 1, rid: "req-1" });
  // What the open screen's own reading does, without leaving it: any write reads the board anew.
  assert.equal(await d.setPinned(true), true);
  assert.equal(d.getSnapshot().problem, null);
  assert.deepEqual([d.getSnapshot().board!.butler.unstarted, d.getSnapshot().board!.tasks.length, d.getSnapshot().elsewhere], [false, 2, true]);

  // Its task's chat and turn aren't on this desktop: the board alone names the request, and that is no turn to answer.
  await d.openCard(row(d, 1), row(d, 1).cards[0]!);
  assert.equal(d.getSnapshot().card, null);
  assert.match(said(d), /#1 still waits.*on another machine.*own board/);
  assert.doesNotMatch(said(d), /[Oo]pen the task's chat|no longer|over/);
  assert.equal(row(d, 1).cards.length, 1, "and it is still there to see");
  assert.deepEqual(await at("taken", { butler_id: far, seq: 1 }), []);
  assert.deepEqual(p.writes(), ["butler/pin"]);
  // One that was answered over there since it was read is over, and is called that.
  const seen = row(d, 1);
  await at("answer", { butler_id: far, seq: 1, rid: "req-1" });
  await d.openCard(seen, seen.cards[0]!);
  assert.match(said(d), /no longer open/);
  assert.doesNotMatch(said(d), /still waits/);
  assert.deepEqual(p.writes(), ["butler/pin"]);
  // What the desktop does pass on goes on, and starts in the project's folder over there.
  for (const part of ["updates", "recs", "followups", "retro"] as const) { await d.load(part); assert.ok(d.getSnapshot()[part].value, part); }
  // Paths in checkouts over there: the desktop doesn't pass those on to a paired device, and says so.
  await d.load("overlap");
  assert.deepEqual([d.getSnapshot().overlap.value, d.getSnapshot().overlap.problem], [undefined, { kind: "conflict", message: "That Butler lives on another machine." }]);
  assert.equal(await d.setTask(row(d, 2), "cancelled"), true);
  assert.equal(row(d, 2).state, "cancelled");
  assert.equal(await d.setTask(row(d, 2), "queued"), true, said(d));
  assert.equal(await at("folder", { butler_id: far, seq: 2 }), "/shop");
});

test("a copy of another machine's Butler is only read", async () => {
  const id = await harbor({ origin: `mirror:${OTHER}` }), p = phone(), d = p.desk(id);
  await d.open();
  assert.deepEqual([d.getSnapshot().access.act, d.getSnapshot().access.answer, d.getSnapshot().access.why], [false, false, "other_machine"]);
  assert.equal(await d.setPinned(true), false);
  assert.deepEqual(p.writes(), []);
});

test("a step's note and what it is made of", async () => {
  const id = await harbor(), d = phone().desk(id);
  await at("plan", { butler_id: id, seq: 1, steps: [{ title: "Look", status: "completed", note: "The tag is there" }, { title: "Ship", status: "in_progress", substeps: [{ title: "Build", status: "completed" }, { title: "Send" }] }] });
  await d.open();
  const plan = row(d, 1).plan!;
  assert.equal(planWord(plan), "1 of 2 steps");
  assert.equal(plan.steps[0]!.note, "The tag is there");
  assert.deepEqual(plan.steps[1]!.substeps, [{ title: "Build", status: "completed" }, { title: "Send", status: "pending" }]);
});

test("resolved follow-ups come by the page, and one from an older page can be opened again", async () => {
  const id = await harbor(), p = phone(), d = p.desk(id);
  for (let i = 1; i <= 23; i++) { await at("say", { butler_id: id, seq: 1, text: `Finding: number ${i}` }); await at("finish", { butler_id: id, seq: 1, result: `Finding: number ${i}` }); await at("again", { butler_id: id, seq: 1 }); }
  await d.open();
  await d.load("updates");
  for (const u of d.getSnapshot().updates.value!.items.slice(0, 23)) {
    assert.equal(await d.saveFollowUp(u, u.body.slice(0, 40), "you"), true, said(d));
    await d.resolveFollowUp(d.getSnapshot().followups.value!.items.find((f) => f.state === "open")!, "done");
  }
  const page = () => d.getSnapshot().followups.value!;
  assert.deepEqual([page().items.length, page().resolved, page().more], [20, 23, 20]);
  const first = page().items.map((f) => f.id);
  await d.pageFollowUps(page().more!);
  assert.deepEqual([page().items.length, page().skip, page().more], [3, 20, undefined]);
  assert.ok(page().items.every((f) => !first.includes(f.id)));
  assert.equal(await d.reopenFollowUp(page().items[0]!), true, said(d));
  assert.equal(page().items.filter((f) => f.state === "open").length, 1);
  await d.pageFollowUps(0);
  assert.equal(page().skip, 0);
});

test("what a Butler starts goes to its task's project, whatever folder the Butler's own chat works in", async () => {
  const id = await harbor({ worktree: true }, [{ title: "Publish", brief: "Ship it" }, { title: "Colours", brief: "Pick", project: "/notes" }]), p = phone();
  const folders: (string | undefined)[] = [];
  const starting: Starting = async (_n, _c, act, folder) => { folders.push(folder); return { did: await act() }; };
  const butlers = createButlers({ app: p.app, link: p.link, starting, clock: p.clock }), d = await butlers.desk(HERE, id);
  await d.open();
  assert.equal(await d.setTask(row(d, 1), "cancelled"), true);
  assert.equal(await d.setTask(row(d, 1), "queued"), true, said(d));
  assert.equal(await at("folder", { butler_id: id, seq: 1 }), "/shop");
  assert.equal(await d.setTask(row(d, 2), "cancelled"), true);
  assert.equal(await d.setTask(row(d, 2), "queued"), true, said(d));
  assert.equal(await at("folder", { butler_id: id, seq: 2 }), "/notes", "a task's own project, not the Butler's");
  await at("recommend", { butler_id: id, items: [{ title: "Rec A", why: "because", brief: "do it", from_task: "#1" }] });
  await at("set_task", { butler_id: id, seq: 2, state: "done" });
  await d.open();
  await d.load("recs");
  assert.equal(await d.startRecs([d.getSnapshot().recs.value!.cards[0]!.rows[0]!]), true, said(d));
  assert.equal(await at("folder", { butler_id: id, seq: 3 }), "/shop");
  const before = (await at<unknown[]>("reviewed")).length;
  assert.equal(await d.startRetro("open"), true, said(d));
  const runs = (await at<{ files: string[]; in_projects: boolean; gone: boolean }[]>("reviewed")).slice(before);
  assert.ok(runs.length > 0, "the reviewer ran");
  for (const r of runs) assert.deepEqual([r.files, r.in_projects, r.gone], [[], false, true], "in an empty folder of its own, which is gone after");
  assert.deepEqual(folders, ["own", "own", "own", "own"]);
});
