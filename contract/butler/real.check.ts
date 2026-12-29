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
import { briefOf, createButlers, createButlerClient, createButlerDesk, findButlers, historyOf, lacks, mayStart, mayTask, nameOf, outcomeOf, pictureWords, planWord, receiptWords, sendWords, storedButler, submittedWords, taskChat, waitOf, type ButlerDesk, type RetroDraft, type Starting, type Task } from "../../shared/butler/index.ts";
import { asRoleBoard, createButlerSetup } from "../../shared/butlerSetup/index.ts";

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
  let lose: ((r: LinkRequest) => boolean) | null = null, then: ((r: LinkRequest, body: unknown) => Promise<{ status?: number; body?: unknown } | void>) | null = null;
  let refuse: ((r: LinkRequest) => boolean) | null = null;
  const link: NodeLink = { async request(r) {
    sent.push(r);
    if (refuse?.(r)) { refuse = null; return { status: 409, body: { error: "no such pending request" } }; }
    const got = await at<{ status: number; body: unknown }>("ask", { method: r.method, path: r.path, body: r.body ?? null });
    if (lose?.(r)) { lose = null; throw Object.assign(new Error("the reply was lost"), { code: "no_reply" }); }
    const other = await then?.(r, got.body);
    return other ? { ...got, ...other } : got;
  } };
  const app = createMystical({ link, pairing: { self: async () => ({ deviceId: PHONE }) } as unknown as NodePairing });
  const clock = { now: () => Date.now(), sleep: () => new Promise<void>(() => {}) };
  const desk = (chatId: string, madeHere = false) => createButlerDesk({ desktop: app.desktop(HERE), butler: createButlerClient(link, HERE), deviceId: PHONE, chatId, madeHere: () => madeHere, clock });
  return { app, link, clock, desk, forget: () => { sent.length = 0; }, writes: () => sent.filter((r) => r.method === "POST").map((r) => r.path.replace("/node/api/", "")), losing: (f: (r: LinkRequest) => boolean) => { lose = f; },
    /** What the desktop says when its connection to the machine that runs the turn broke (node_run respond): the request stays listed, and the answer may be there. */
    refusing: (f: (r: LinkRequest) => boolean) => { refuse = f; }, after: (f: NonNullable<typeof then>) => { then = f; },
    setup: () => createButlerSetup({ link, desktop: app.desktop(HERE), deviceId: async () => PHONE, local: () => ({ sending: false, unsure: false }) }),
    role: async (id: string) => { const b = asRoleBoard((await link.request({ nodeId: HERE, method: "GET", path: `/node/api/butler?session=${id}` })).body); return b?.state ?? null; },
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
  assert.deepEqual(d.getSnapshot().access, { read: true, private: true, act: true, pin: true, answer: true, openTasks: true, why: null });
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

test("the empty board of another machine proves no Butler: an ordinary chat over there, or one that stepped down, gets nothing", async () => {
  const plain = await harbor({ far: true, plain: true }, []), p = phone(), d = p.desk(plain);
  await d.open();
  assert.deepEqual([d.getSnapshot().board, d.getSnapshot().problem], [null, { kind: "unavailable", why: "not_butler", message: "This chat isn't a Butler." }]);
  assert.equal(await d.setPinned(true), false);

  const id = await harbor({ far: true }, []), q = phone(), e = q.desk(id);
  await e.open();
  assert.equal(e.getSnapshot().access.act, true);
  await at("step_down", { butler_id: id });
  assert.equal(await e.setPinned(true), false, "what it was a moment ago grants nothing");
  await e.open();
  assert.equal(e.getSnapshot().board, null);
  assert.deepEqual([p.writes(), q.writes()], [[], []]);

  const low = await harbor({ far: true }, []), f = phone().desk(low);
  await f.open();
  await at("level", { to: "work" });
  await f.load("updates");
  assert.deepEqual([f.getSnapshot().access.act, f.getSnapshot().access.answer], [false, false]);
  await at("level", { to: "run" });
  await f.load("updates");
  assert.equal(f.getSnapshot().board, null);
});

test("its role: not begun over there is neither a former Butler nor one to change from here", async () => {
  const p = phone(), s = p.setup(), far = await harbor({ far: true }, []), former = await harbor(), here = await harbor(), copy = await harbor({ origin: `mirror:${OTHER}` }, []);
  await at("step_down", { butler_id: former });
  assert.deepEqual([await p.role(here), await p.role(former), await p.role(far)], ["butler", "former", "unstarted"]);
  const why = async (id: string) => { const r = await s.reviewRole(id); return r.ok ? r.value.to : r.problem.kind === "blocked" ? r.problem.blocks.map((b) => b.why) : r.problem.kind; };
  assert.deepEqual(await why(far), ["other_machine"]);
  await at("begin", { butler_id: far });
  assert.equal(await p.role(far), "butler");
  assert.deepEqual(await why(far), ["other_machine"], "nor after its first turn");
  assert.ok(((await why(copy)) as string[]).includes("other_machine"));
  assert.deepEqual(p.writes(), []);
});

test("a new Butler that is sent to another machine before its board is read is still the Butler it was made", async () => {
  await harbor({}, []);
  const p = phone(), s = p.setup(), r = await s.reviewNew("/notes");
  assert.ok(r.ok, JSON.stringify(r));
  p.after(async (q, body) => { if (q.method === "POST" && q.path.endsWith("/sessions")) await at("send_away", { butler_id: (body as { session: { id: string } }).session.id }); });
  const got = await s.create(r.value, { confirmed: true });
  assert.ok(got.ok);
  assert.equal(got.value.state, "made");
  assert.deepEqual(p.writes(), ["sessions"]);
});

test("what a waiting task waits for, as the desktop says it, and nothing once access goes", async () => {
  const id = await harbor(), d = phone().desk(id);
  for (const seq of [1, 2]) await at("finish", { butler_id: id, seq, result: "Checks are running" });
  await at("wait", { butler_id: id, seq: 1, commands: ["npm test", "npm run lint"], then: "Report what failed", held: "waiting" });
  await d.open();
  assert.deepEqual(waitOf(row(d, 1)), { checks: ["npm test", "npm run lint (not started, in line for a slot)"], then: "Report what failed" });
  assert.equal(row(d, 1).live, "waiting");
  assert.equal(waitOf(row(d, 2)), null, "one that only ended its turn waits for nothing we know of");
  await at("again", { butler_id: id, seq: 1 });
  await d.open();
  assert.equal(waitOf(row(d, 1)), null, "it works again");
  await at("level", { to: "run" });
  await d.load("updates");
  assert.equal(d.getSnapshot().board, null);
});

test("what was done with a follow-up, and only where this phone may read them", async () => {
  const id = await harbor(), d = phone().desk(id), day = (n: number) => (n > Date.now() / 1000 + 3600 ? "later" : "today");
  await at("say", { butler_id: id, seq: 1, text: "Finding: rollback needed" });
  await d.open();
  await d.load("updates");
  assert.equal(await d.saveFollowUp(d.getSnapshot().updates.value!.items[0]!, "Test it", "you"), true, said(d));
  const it = () => d.getSnapshot().followups.value!.items[0]!;
  assert.deepEqual(historyOf(it(), day), []);
  assert.equal(await d.deferFollowUp(it(), Math.floor(Date.now() / 1000) + 90000), true);
  assert.equal(await d.resolveFollowUp(it(), "It works"), true);
  assert.equal(await d.reopenFollowUp(it()), true);
  assert.deepEqual(historyOf(it(), day).map((h) => h.text), ["Opened again today", "Resolved today: It works", "Put off today, until later"]);
  await at("level", { to: "work" });
  await d.load("followups");
  await d.load("updates");
  assert.equal(d.getSnapshot().followups.value, undefined);
});

test("the newest unread finding is on the board and opens as the desktop has it, here and from another machine, and reading marks nothing", async () => {
  for (const far of [false, true]) {
    const id = await harbor(far ? { far: true } : {}, far ? [] : TASKS), own = far ? await at<string>("begin", { butler_id: id }) : id, p = phone(), d = p.desk(id), on = { butler_id: own };
    if (far) await at("add", { ...on, tasks: TASKS });
    await d.open();
    assert.deepEqual(d.getSnapshot().board!.updates, { unread: 0 }, `nothing said yet ${far}`);
    await at("say", { ...on, seq: 1, text: "Finding: the old page has no way back" });
    await at("say", { ...on, seq: 2, text: "Half of the colours are picked" });
    const board = () => d.getSnapshot().board!, found = () => d.getSnapshot().updates.value!.items;
    for (let i = 0; i < 3; i++) { d.suspend(); await d.open(); await d.findUpdates("highlights", ""); }
    assert.deepEqual(board().updates, { unread: 2, highlight: "#1 · Finding: the old page has no way back" }, `${far}`);
    assert.deepEqual(found().map((u) => [u.task, u.read]), [[1, false]]);
    await d.findUpdates("", ""); assert.deepEqual(found().map((u) => u.read), [false, false]);
    assert.deepEqual(p.writes(), [], "looking marks nothing");
    await d.findUpdates("highlights", "");
    assert.equal(await d.markRead(found()), true, said(d));
    await d.open(); await d.findUpdates("highlights", "");
    assert.deepEqual([board().updates, found()], [{ unread: 1 }, []]);
    // Less access: still to read, not to mark. At run nothing of it stays.
    await at("level", { to: "work" }); await d.findUpdates("", "");
    assert.deepEqual([found().length, d.getSnapshot().access.act, board().followups], [2, false, null]);
    assert.equal(await d.markRead(found()), false); assert.deepEqual(p.writes(), ["butler/read"]);
    await at("level", { to: "run" }); await d.findUpdates("", "");
    assert.deepEqual([d.getSnapshot().board, d.getSnapshot().updates.value], [null, undefined]);
    await at("level", { to: "admin" });
  }
});

test("what was set aside in a Retro and is due, without one being open", async () => {
  const id = await harbor(), p = phone(), d = p.desk(id), now = Date.now() / 1000;
  // In this order: the next Retro would take up one that is due.
  await at("set_aside", { butler_id: id, title: "Not yet", until: now + 90000 });
  await at("set_aside", { butler_id: id, title: "Keep the winter page?", until: now - 60 });
  await d.open();
  assert.deepEqual(d.getSnapshot().board!.retro!.due.map((x) => x.title), ["Keep the winter page?"]);
  assert.equal(d.getSnapshot().board!.retro!.state, undefined);
  assert.deepEqual(p.writes(), []);
  await at("level", { to: "run" });
  await d.load("retro");
  assert.equal(d.getSnapshot().board, null);
});

test("the two shapes a role comes in: a boolean in the list, the stored text or null on the chat's own page", async () => {
  const p = phone(), get = async (path: string) => (await p.link.request({ nodeId: HERE, method: "GET", path: `/node/api/${path}` })).body as { session: Record<string, unknown>; sessions: Record<string, unknown>[] };
  const cases = [[{}, true], [{ far: true }, true], [{ plain: true }, false], [{ far: true, plain: true }, false]] as const, ids: string[] = [];
  for (const [more] of cases) ids.push(await harbor(more, []));
  // The desktop keeps its list for two seconds, and these were made behind its back.
  let list = (await get("sessions")).sessions;
  for (let i = 0; i < 100 && !ids.every((id) => list.some((c) => c.id === id)); i++) { await new Promise((ok) => setTimeout(ok, 100)); list = (await get("sessions")).sessions; }
  for (const [i, [more, is]] of cases.entries()) {
    const id = ids[i]!, page = (await get(`sessions/${id}?tail=1`)).session, row_ = list.find((c) => c.id === id)!;
    assert.deepEqual([typeof page.butler, storedButler(page), row_.butler], [is ? "string" : "object", is, is], JSON.stringify(more));
    if (!is) { assert.equal(page.butler, null); continue; }
    await at("step_down", { butler_id: id });
    const later = (await get(`sessions/${id}?tail=1`)).session;
    assert.deepEqual([later.butler, storedButler(later)], [null, false]);
    // The list may still call it a Butler. Setup never offers to end a role on that word.
    const r = await p.setup().reviewRole(id);
    assert.notEqual(r.ok && r.value.to, "chat", JSON.stringify(more));
  }
  assert.deepEqual(p.writes(), []);
});

test("Pin: nothing leaves for a chat that is no Butler, or whose row is stale, late or can't be read after a good first read", async () => {
  const aRow = (id: string) => (r: LinkRequest) => r.method === "GET" && r.path.startsWith(`/node/api/sessions/${id}`);
  const opened = async (more: object) => { const id = await harbor(more, []), p = phone(), d = p.desk(id); await d.open(); return { id, p, d, act: () => d.getSnapshot().access.act }; };
  const none = async (x: Awaited<ReturnType<typeof opened>>, what: string) => {
    assert.equal(await x.d.setPinned(true), false, what);
    assert.deepEqual([x.act(), x.p.writes()], [false, []], what);
  };
  await none(await opened({ far: true, plain: true }), "an ordinary chat over there");
  await none(await opened({ plain: true }), "an ordinary chat here");
  for (const far of [true, false]) {
    const x = await opened({ far });
    assert.equal(x.act(), true);
    await at("step_down", { butler_id: x.id });
    await none(x, `stepped down since it was read, far ${far}`);
    await x.d.open();
    await none(x, `and once read again, far ${far}`);
  }
  for (const [what, bad] of [
    ["a row that doesn't say", (b: { session: object }) => ({ body: { ...b, session: { ...b.session, butler: undefined } } })],
    ...["{", "{}", "[]", "true", true, 1, {}, '{"since":null}'].map((butler) => [`a row that says ${JSON.stringify(butler)}`, (b: { session: object }) => ({ body: { ...b, session: { ...b.session, butler } } })] as const),
    ["no answer to who it is", () => ({ status: 503, body: { error: "busy" } })],
    ["a chat that is gone", () => ({ status: 404, body: { error: "not found" } })],
  ] as const) {
    const x = await opened({ far: true });
    assert.equal(x.act(), true, what);
    x.p.after(async (r, b) => (aRow(x.id)(r) ? bad(b as { session: object }) : undefined));
    assert.equal(await x.d.setPinned(true), false, what);
    assert.deepEqual(x.p.writes(), [], what);
  }
  // A row asked for while it was a Butler comes in after the newer one that says it isn't.
  const x = await opened({ far: true });
  let let_go = () => {}, first = true;
  const held = new Promise<void>((ok) => { let_go = ok; });
  x.p.after(async (r) => { if (aRow(x.id)(r) && first) { first = false; await held; } });
  const slow = x.d.load("updates");
  while (first) await new Promise((ok) => setTimeout(ok, 5));
  await at("step_down", { butler_id: x.id });
  await none(x, "stepped down while an older read is on its way");
  let_go();
  await slow;
  await none(x, "and after that read came in");
});

test("Pin: a real one that hasn't begun over there can be pinned, before, across and after its first turn", async () => {
  const id = await harbor({ far: true }, []), p = phone(), d = p.desk(id);
  await d.open();
  assert.deepEqual([d.getSnapshot().board!.butler.unstarted, await d.setPinned(true)], [true, true]);
  await at("begin", { butler_id: id });
  assert.equal(await d.setPinned(false), true, said(d));
  assert.deepEqual([d.getSnapshot().board!.butler.unstarted, d.getSnapshot().elsewhere, d.getSnapshot().access.act], [false, true, true]);
  assert.equal(await d.setPinned(true), true, said(d));
  assert.deepEqual(p.writes(), ["butler/pin", "butler/pin", "butler/pin"]);
});

test("a reason typed on a real request is there again after a refusal that proves nothing, and only until it is over", async () => {
  const id = await harbor(), p = phone(), d = p.desk(id), openIt = () => d.openCard(row(d, 1), row(d, 1).cards[0]!), key = () => d.getSnapshot().card!.key, draft = { say: "Not on a Friday", picks: [] };
  await at("card", { butler_id: id, seq: 1, rid: "req-1" });
  await d.open();
  await openIt();
  d.keepDraft(key(), draft);
  p.refusing((r) => r.path.endsWith("/respond"));
  assert.equal(await d.answerPermission(key(), "deny", draft.say), false);
  assert.match(said(d), /didn't confirm this.*isn't known whether it counted.*still lists it as waiting.*may yet arrive/);
  assert.doesNotMatch(said(d), /Not done|Nothing was sent|took your answer/);
  assert.equal(d.getSnapshot().card, null);
  await openIt();
  assert.deepEqual([d.draftOf(key()), p.writes().length], [draft, 1]);
  assert.match(d.getSnapshot().card!.note ?? "", /may still arrive/);
  // Its turn ends and the next one asks under the same id.
  await at("finish", { butler_id: id, seq: 1, result: "Stopped" });
  await at("again", { butler_id: id, seq: 1 });
  await at("card", { butler_id: id, seq: 1, rid: "req-1" });
  await d.open();
  await openIt();
  assert.deepEqual([d.draftOf(key()), d.getSnapshot().card!.note, p.writes().length], [null, undefined, 1]);
});

test("a real question's picks come back after a lost answer only while it still waits", async () => {
  const id = await harbor(), p = phone(), d = p.desk(id), openIt = () => d.openCard(row(d, 2), row(d, 2).cards[0]!), draft = { say: "", picks: [{ labels: ["Red"], notes: "a dark one" }] };
  await at("card", { butler_id: id, seq: 2, rid: "q-1", tool: "AskUserQuestion", input: PICK });
  await d.open();
  await openIt();
  d.keepDraft(d.getSnapshot().card!.key, draft);
  p.refusing((r) => r.path.endsWith("/respond"));
  const say = [{ header: "Colour", ...draft.picks[0]! }];
  assert.equal(await d.answerQuestion(d.getSnapshot().card!.key, say), false);
  await openIt();
  assert.deepEqual(d.draftOf(d.getSnapshot().card!.key), draft);
  // This one arrives, and only its reply is lost.
  p.losing((r) => r.path.endsWith("/respond"));
  assert.equal(await d.answerQuestion(d.getSnapshot().card!.key, say), false);
  assert.match(said(d), /isn't known.*shows that it was answered/);
  assert.equal((await at<unknown[]>("taken", { butler_id: id, seq: 2 })).length, 1);
  assert.deepEqual([row(d, 2).cards.length, p.writes().length], [0, 2]);
});

test("the chat of a task on another machine: nothing under its id here, until the desktop's list has a copy", async () => {
  const id = await harbor({ far: true }, []), p = phone(), d = p.desk(id), far = await at<string>("begin", { butler_id: id });
  await at("add", { butler_id: far, tasks: TASKS });
  await d.open();
  const s = d.getSnapshot();
  assert.deepEqual([s.elsewhere, s.runsOn], [true, OTHER]);
  assert.equal(taskChat(s, row(d, 1).session!), null);
  const copy = await at<string>("copy", { machine: OTHER }), third = await at<string>("copy", { machine: "77".repeat(16) }), team = await at<string>("copy", { machine: OTHER, origin: "team:x" }), own = await at<string>("make", { plain: true });
  type Row = { id: string; origin?: string | null };
  const list = async () => ((await p.link.request({ nodeId: HERE, method: "GET", path: "/node/api/sessions" })).body as { sessions: Row[] }).sessions;
  let rows = await list();
  // The desktop keeps its list for two seconds.
  for (let i = 0; i < 100 && ![copy, third, team, own].every((x) => rows.some((r) => r.id === x)); i++) { await new Promise((ok) => setTimeout(ok, 100)); rows = await list(); }
  assert.deepEqual([copy, third, team, own].map((x) => taskChat(s, x, rows.find((r) => r.id === x))), ["copy", null, null, null]);
});

const LOOK = [{ title: "v1 or v2?", presets: [{ label: "v1", description: "", recommended: false }, { label: "v2", description: "", recommended: false }] }, { kind: "text", section: "q", title: "Which name?" }, { kind: "text", section: "q", title: "Which day?" }];
type Msg = { butler: string; text: string; images: string[] };
/** An open Retro on the phone's screen, its first own item answered from the phone. `task`: a task's request is in it as well. */
async function retro({ far = false, task = false } = {}) {
  const id = await harbor(far ? { far: true } : {}, far ? [] : TASKS), own = far ? await at<string>("begin", { butler_id: id }) : id;
  if (far) await at("add", { butler_id: own, tasks: TASKS });
  if (task) await at("card", { butler_id: own, seq: 1, rid: "req-1" });
  await at("review", { butler_id: own, items: LOOK });
  const p = phone(), d = p.desk(id), seen = () => d.getSnapshot().retro.value!, item = (t: string) => seen().items.find((i) => i.title === t)!, before = (await at<Msg[]>("messages")).length;
  await d.open();
  await d.load("retro");
  assert.equal(await d.draftRetro(item("v1 or v2?"), { state: "answered", picks: [1], none: false, reply: "" }), true);
  assert.equal(d.getSnapshot().notice, null, "kept as it was given, and nothing else moved");
  return { id, own, p, d, seen, item, ends: () => p.writes().filter((w) => /retro\/(send|drop|submit|dismiss)|respond|butler\/reply/.test(w)), told: async () => (await at<Msg[]>("messages")).slice(before), decided: () => at<string[]>("decided", { butler_id: own }) };
}

/** It is sent, and the desktop took it in. That is never success: here no agent is there to be handed it. */
async function taken(s: Awaited<ReturnType<typeof retro>>): Promise<void> {
  const v = s.seen();
  assert.equal(await s.d.sendRetro(v), false);
  assert.match(said(s.d), /^Your answers in Retro 1 are saved on /);
  assert.equal(s.seen().retro!.state, "submitted");
}

test("Retro, exact: it is sent once as it was read, what was left stays open, and a lost reply is no second send", async () => {
  for (const far of [false, true]) {
    const s = await retro({ far, task: !far }), name = nameOf(s.seen())!, counts = s.seen().retro!.pictures;
    assert.equal(name.butler, s.own);
    // A desktop from before it counted pictures says nothing of them, here or in its receipt. One that does says so in both.
    if (counts !== undefined) assert.deepEqual(counts, { count: 0, limit: 8, ready: true });
    if (!far) assert.equal(s.seen().items[0]!.answerable, true, "a request is in it, and nobody decided it");
    s.p.losing((r) => r.path.endsWith("retro/send"));
    assert.equal(await s.d.sendRetro(s.seen()), false);
    assert.match(said(s.d), /isn't known whether this arrived.*shows as submitted now, which doesn't say from where/);
    assert.equal(nameOf(s.seen()), null, "nothing left to send with");
    assert.equal(await s.d.sendRetro(s.seen()), false);
    assert.deepEqual([s.ends(), await s.decided()], [["butler/retro/send"], ["v2"]]);
    const [msg, ...more] = await s.told();
    assert.equal(more.length, 0);
    assert.match(msg!.text, far ? /LEFT OPEN \(2/ : /LEFT OPEN \(3/);
    // The very same request once more, as a tap from an older screen would: the desktop gives the first one's receipt.
    const again = await createButlerClient(s.p.link, HERE).sendRetro(s.id, name);
    // From 866076cb on it also lists the requests whose answer isn't sure: none here.
    assert.ok(again.ok); const { unsure = [], delivery, ...first } = again.value; assert.deepEqual(unsure, []);
    // Here the message only went to a stand-in for the queue, so the desktop can't say how far it got.
    if (delivery) assert.equal(delivery.state, "unsure");
    assert.deepEqual({ ok: true, value: first }, { ok: true, value: { again: true, told: true, missed: [], ...(counts ? { outcome: "sent", pictures: { saved: 0, sent: 0, items: {} } } : { outcome: null }) } });
    assert.equal((await s.told()).length, 1);
    if (!far) assert.deepEqual(await at("taken", { butler_id: s.id, seq: 1 }), [], "the task's request still waits");
  }
});

test("Retro, exact: one that would answer a task's request isn't sent from here, and can still be dropped", async () => {
  const s = await retro({ task: true });
  await at("draft", { butler_id: s.id, item: s.seen().items[0]!.id, picks: [0], state: "answered" });
  assert.equal(await s.d.sendRetro(s.seen()), false, "decided on the dashboard since it was read");
  assert.match(said(s.d), /Nothing was sent.*changed.*Look through it again/);
  assert.equal(await s.d.sendRetro(s.seen()), false);
  assert.match(said(s.d), /would also answer a request.*send this Retro on the desktop/);
  assert.deepEqual(s.ends(), []);
  assert.equal(await s.d.dropRetro(s.seen()), true, said(s.d));
  assert.match(said(s.d), /is dropped. Nothing in it was sent/);
  assert.deepEqual([s.ends(), await s.told(), await s.decided(), await at("taken", { butler_id: s.id, seq: 1 })], [["butler/retro/drop"], [], [], []]);
});

test("Retro, receipt: an answer to a request that may have arrived is said so, and the same Retro again answers nothing twice", async () => {
  for (const how of ["after", "before", "raised", "refused", "taken"]) {
    const s = await retro({ task: true }), ask = s.seen().items[0]!, was = (await at<string[]>("tries")).length;
    await at("losing", { butler_id: s.id, seq: 1, how });
    await at("draft", { butler_id: s.id, item: ask.id, picks: [0], state: "answered" });
    await s.d.load("retro");
    const v = s.seen(), name = nameOf(v)!, raw = createButlerClient(s.p.link, HERE);
    // This phone doesn't send such a Retro. By its client alone, for what the desktop then answers.
    assert.equal(await s.d.sendRetro(v), false); assert.deepEqual(s.ends(), [], how);
    const got = await raw.sendRetro(s.id, name);
    assert.ok(got.ok, JSON.stringify(got));
    const lost = ["after", "before", "raised"].includes(how), r = got.value, tells = r.unsure !== undefined, words = receiptWords(v, r, "Studio");
    assert.deepEqual([r.told, r.missed, tells ? r.unsure : [], outcomeOf(v, r), lacks(v, r)], [true, how === "taken" ? [] : [ask.id], tells && lost ? [ask.id] : [], r.delivery ? "unsure" : "taken", how !== "taken"], how);
    if (tells && lost) { assert.match(words, /may have arrived, or not: “/); assert.doesNotMatch(words, /didn't go through/); }
    else if (how === "taken") assert.doesNotMatch(words, /request/);
    else { assert.match(words, /1 request didn't go through: “.*Whether it still waits is on the task/); assert.doesNotMatch(words, /already/); }
    const reached = await at<unknown[]>("taken", { butler_id: s.id, seq: 1 });
    assert.equal(reached.length, ["after", "raised", "taken"].includes(how) ? 1 : 0, how);
    assert.deepEqual(await raw.sendRetro(s.id, name), { ok: true, value: { ...r, again: true } }, how);
    assert.deepEqual([(await at<string[]>("tries")).length - was, (await at<unknown[]>("taken", { butler_id: s.id, seq: 1 })).length, (await s.told()).length, await s.decided()], [1, reached.length, 1, ["v2"]], `${how}: once`);
  }
});

test("Retro, exact: a draft or a newer Retro from the desktop, before the tap or as it leaves, is never sent for", async () => {
  const s = await retro(), day = s.item("Which day?").id;
  await at("draft", { butler_id: s.id, item: day, later_until: "next" });
  assert.equal(await s.d.sendRetro(s.seen()), false);
  assert.match(said(s.d), /Nothing was sent.*changed/);
  assert.deepEqual([s.ends(), s.item("Which day?").state], [[], "later"], "and what it is now is on screen");
  // Between the last read and the write only the desktop can tell. Passed on by another machine, it says no without the reason.
  for (const far of [false, true]) {
    const r = await retro({ far }), at_ = r.item("Which day?").id;
    let armed = true;
    r.p.after(async (q) => { if (armed && q.method === "GET" && q.path.includes("butler/retro?")) { armed = false; await at("draft", { butler_id: r.own, item: at_, reply: "Friday", state: "answered" }); } });
    assert.equal(await r.d.sendRetro(r.seen()), false);
    assert.match(said(r.d), far ? /didn't confirm this.*isn't known.*still open, and isn't what you read/ : /^Nothing was sent.*changed.*still open, and isn't what you read/);
    assert.deepEqual([r.ends().length, (await r.told()).length, (await r.decided()).length], [1, 0, 0]);
  }
});

test("Retro, exact: saved but not surely told is said, and a second tap at once is one send", async () => {
  const s = await retro();
  await at("messages", { to: false });
  const [a, b] = await Promise.all([s.d.sendRetro(s.seen()), s.d.sendRetro(s.seen())]);
  await at("messages", { to: true });
  assert.deepEqual([a, b, s.ends().length], [false, false, 1]);
  assert.match(said(s.d), /^Your answers in Retro 1 are saved on .*isn't known whether the message reached the Butler/);
  assert.equal(s.d.getSnapshot().notice!.tone, "warn");
  assert.deepEqual(await s.decided(), ["v2"]);
});

test("Retro, exact: lower access or another role after it was read sends nothing and leaves nothing to send with", async () => {
  for (const [how, more] of [["level", { to: "work" }], ["level", { to: "run" }], ["level", { to: null }], ["switch", { to: false }], ["step_down", {}]] as const) {
    const s = await retro(), seen = s.seen();
    await at(how, how === "step_down" ? { butler_id: s.id } : more);
    for (const end of [s.d.sendRetro, s.d.dropRetro]) assert.equal(await end(seen), false, how);
    assert.deepEqual([s.ends(), await s.told()], [[], []], `${how} ${JSON.stringify(more)}`);
    if (how === "level" && more.to === "work") { await s.d.load("retro"); assert.equal(nameOf(s.seen()), null); }
    else if (how !== "step_down") assert.equal(s.d.getSnapshot().retro.value, undefined, "its contents are gone");
    await at("level", { to: "admin" });
    await at("switch", { to: true });
  }
});

test("Retro, pictures: another one, before the tap or as it leaves, isn't what was read, and a draft leaves them be", async () => {
  const s = await retro(), day = s.item("Which day?").id, put = (more = {}) => at<string[]>("picture", { butler_id: s.id, item: day, ...more });
  const [first] = await put();
  await s.d.load("retro");
  const exact = nameOf(s.seen())!.exact;
  assert.match(pictureWords(s.item("Which day?"), true)!, /^1 picture added on the desktop. It can only be seen there/);
  // One off, one on: as many as before.
  await put({ remove: 0 });
  const [second] = await put();
  assert.notEqual(second, first);
  assert.equal(await s.d.sendRetro(s.seen()), false);
  assert.match(said(s.d), /^Nothing was sent.*changed/);
  assert.equal(s.ends().length, 0);
  assert.notEqual(nameOf(s.seen())!.exact, exact, "the question on screen was about the other name");
  // After the phone's last look, only the desktop can tell.
  let armed = true;
  s.p.after(async (q) => { if (armed && q.method === "GET" && q.path.includes("butler/retro?")) { armed = false; await put({ remove: 0 }); await put(); } });
  assert.equal(await s.d.sendRetro(s.seen()), false);
  assert.match(said(s.d), /^Nothing was sent.*changed/);
  assert.deepEqual([s.ends().length, await s.told()], [1, []]);

  const there = s.item("Which day?").images;
  const drafts: RetroDraft[] = [{ state: "answered", picks: [], none: false, reply: "Friday" }, { state: "open", picks: [], none: false, reply: "" }, { later: "next" }];
  for (const draft of drafts) {
    assert.equal(await s.d.draftRetro(s.item("Which day?"), draft), true);
    assert.deepEqual([s.d.getSnapshot().notice, s.item("Which day?").images], [null, there]);
  }
  // One that is added while a draft is kept is said, and stays.
  s.p.after(async (q) => { if (!armed && q.path.endsWith("retro/item")) { armed = true; await put(); } });
  assert.equal(await s.d.draftRetro(s.item("Which day?"), { state: "answered", picks: [], none: false, reply: "Monday" }), true);
  assert.match(said(s.d), /changed on the desktop while your answer was kept/);
  assert.deepEqual([s.item("Which day?").images!.length, s.item("Which day?").reply], [2, "Monday"]);
});

/** That Retro with a picture on "Which day?" and two on "Which name?", read again. */
async function pictured(far = false) {
  const s = await retro({ far }), day = s.item("Which day?").id, name = s.item("Which name?").id, put = (item: string, more = {}) => at<string[]>("picture", { butler_id: s.own, item, ...more });
  await put(day); await put(name); await put(name);
  await s.d.load("retro");
  return { ...s, day, name, put };
}

test("Retro, pictures: those set aside or left open go too, every one, as was said", async () => {
  for (const far of [false, true]) {
    const s = await pictured(far);
    assert.deepEqual([s.seen().retro!.pictures, s.item("Which name?").pictures, s.item("Which day?").pictures, s.item("v1 or v2?").pictures], [{ count: 3, limit: 8, ready: true }, ["ready", "ready"], ["ready"], undefined]);
    assert.equal(await s.d.draftRetro(s.item("Which day?"), { later: "next" }), true);
    assert.match(sendWords(s.seen(), "Studio", "default"), /3 pictures added on the desktop go along too: 2 on “Which name\?” \(left open\), 1 on “Which day\?” \(set aside\). They can only be seen there/);
    await taken(s);
    assert.deepEqual((await s.told()).map((m) => m.images.length), [3]);
  }
});

test("Retro, pictures: one that can't go, or one too many, sends nothing, says where, and leaves drafts and dropping alone", async () => {
  for (const [off, why] of [["gone", /Picture 2 is gone there/], ["changed", /Picture 2 isn't the file that was added/], ["unknown", /Picture 2 was added before.*Remove it there and add it again/], ["big", /Picture 1 is over.*Picture 2 is over/]] as const) {
    const s = await pictured();
    if (off === "big") await at("limits", { mb: 0 }); else await s.put(s.name, { off });
    await s.d.load("retro");
    assert.match(pictureWords(s.item("Which name?"), true)!, why);
    assert.equal(await s.d.sendRetro(s.seen()), false);
    assert.match(said(s.d), /^Nothing was sent. A picture in it can't go.*“Which name\?”/);
    assert.equal(await s.d.draftRetro(s.item("Which name?"), { state: "answered", picks: [], none: false, reply: "Ada" }), true);
    assert.deepEqual([s.d.getSnapshot().notice, s.item("Which name?").reply, s.ends()], [null, "Ada", []]);
    await at("limits");
    if (off === "unknown") {
      // What the words ask for is what helps.
      await s.put(s.name, { remove: 1 }); await s.put(s.name);
      await s.d.load("retro");
      await taken(s);
    } else assert.equal(await s.d.dropRetro(s.seen()), true, said(s.d));
    assert.equal((await s.told()).length, off === "unknown" ? 1 : 0);
  }
  const s = await pictured();
  await at("limits", { count: 2 });
  await s.d.load("retro");
  assert.equal(await s.d.sendRetro(s.seen()), false);
  assert.match(said(s.d), /^Nothing was sent. It has 3 pictures, and the Butler's machine sends at most 2 at once/);
  await at("limits", { count: 3 });
  await s.d.load("retro");
  await taken(s);
});

test("Retro, pictures: one that goes bad, or a lower limit, before the last look or after it, is no send and no second try", async () => {
  const early = await pictured();
  await early.put(early.name, { off: "gone" });
  assert.equal(await early.d.sendRetro(early.seen()), false, "the exact Retro is the same, its picture isn't there");
  assert.match(said(early.d), /^Nothing was sent.*A picture in it can't go/);
  assert.deepEqual(early.ends(), []);
  for (const [far, how, why] of [[false, "gone", /^Nothing was sent. A picture in it can't go as it was added: “Which name\?”.*It is still open/], [false, "limit", /^Nothing was sent. It has more pictures than the Butler's machine sends.*It is still open.*at most 2/],
    [true, "gone", /didn't confirm this. It isn't known.*still open\. The first try may yet arrive\. A picture in it can't go/], [true, "limit", /didn't confirm this. It isn't known.*at most 2/]] as const) {
    const s = await pictured(far);
    let armed = true;
    s.p.after(async (q) => { if (armed && q.method === "GET" && q.path.includes("butler/retro?")) { armed = false; await (how === "limit" ? at("limits", { count: 2 }) : s.put(s.name, { off: "gone" })); } });
    assert.equal(await s.d.sendRetro(s.seen()), false);
    assert.match(said(s.d), why);
    assert.equal(await s.d.sendRetro(s.seen()), false, "held here now");
    assert.deepEqual([s.ends(), await s.told(), await s.decided()], [["butler/retro/send"], [], []]);
    await at("limits");
  }
});

test("Retro, pictures: saved but not surely told, or a lost receipt, is no success", async () => {
  const s = await pictured();
  await at("messages", { to: false });
  assert.equal(await s.d.sendRetro(s.seen()), false);
  await at("messages", { to: true });
  assert.match(said(s.d), /are saved on .*isn't known whether the message reached the Butler/);
  assert.equal(s.d.getSnapshot().notice!.tone, "warn");
  const lost = await pictured();
  lost.p.losing((r) => r.path.endsWith("retro/send"));
  assert.equal(await lost.d.sendRetro(lost.seen()), false);
  assert.match(said(lost.d), /isn't known whether this arrived.*shows as submitted now/);
  assert.deepEqual([s.ends().length, lost.ends().length, (await lost.told()).length], [1, 1, 1]);
});

test("Retro, older: a desktop that doesn't say whether pictures would go gets none, and one without any is still sent", async () => {
  const s = await retro(), day = s.item("Which day?").id;
  // On a desktop that says it, take it off, as one from before would answer.
  s.p.after(async (q, body) => {
    const b = body as { retro?: unknown; items?: Record<string, unknown>[] }, bare = (x: object) => { const { pictures: _, outcome: __, delivery: ___, ...r } = x as Record<string, unknown>; return r; };
    if (q.path.endsWith("retro/send")) return { body: bare(b) };
    if (q.path.includes("butler/retro?") && b.retro) return { body: { ...b, retro: bare(b.retro as object), items: b.items!.map(bare) } };
  });
  await at("picture", { butler_id: s.id, item: day });
  await s.d.load("retro");
  assert.ok(nameOf(s.seen()));
  assert.match(pictureWords(s.item("Which day?"), true)!, /doesn't say whether it can go along/);
  assert.equal(await s.d.sendRetro(s.seen()), false);
  assert.match(said(s.d), /^Nothing was sent. It has 1 picture.*takes a newer Mystical/);
  assert.equal(await s.d.draftRetro(s.item("Which day?"), { state: "answered", picks: [], none: false, reply: "Friday" }), true);
  assert.deepEqual([s.ends(), s.item("Which day?").reply], [[], "Friday"]);
  await at("picture", { butler_id: s.id, item: day, remove: 0 });
  await s.d.load("retro");
  await taken(s);
  assert.equal((await s.told()).length, 1); assert.match(said(s.d), /Whether the message reached the Butler isn't said/);
});

test("Retro, older: a desktop that names no exact Retro keeps drafts, and is never sent the older submit", async () => {
  const s = await retro();
  // On a desktop that has it, take it off, as one from before would answer.
  if (nameOf(s.seen())) {
    s.p.after(async (q, body) => { const b = body as { retro?: Record<string, unknown> }; if (q.path.includes("butler/retro?") && b.retro) { const { exact: _, butler: __, ...r } = b.retro; return { body: { ...b, retro: r } }; } });
    await s.d.load("retro");
  }
  assert.equal(nameOf(s.seen()), null);
  assert.deepEqual([await s.d.sendRetro(s.seen()), await s.d.dropRetro(s.seen())], [false, false]);
  assert.equal(await s.d.draftRetro(s.item("Which name?"), { state: "answered", picks: [], none: false, reply: "Ada" }), true);
  assert.deepEqual([s.ends(), await s.told(), s.item("Which name?").reply], [[], [], "Ada"]);
});

// ── How far its message got: the desktop's own queue and start of a turn, with nothing where the agent would be ──

type Turn = [prompt: string, pictures: number];
/** A Retro to be sent to a Butler that is in a turn, by the desktop's own queue. `again`: the app comes back and looks. */
async function queued({ far = false, idle = false, task = false } = {}) {
  const s = await retro({ far, task }), on = { butler_id: s.own }, id = s.seen().retro!.id;
  await at("busy", { ...on, idle });
  await s.d.load("retro");
  const word = () => submittedWords(s.seen())?.word, turns = (n = 0) => at<Turn[]>("started", { ...on, n });
  return { ...s, on, retroId: id, word, turns, sends: () => s.ends().filter((w) => w.endsWith("retro/send")).length, again: async () => { s.d.suspend(); await s.d.open(); await s.d.load("retro"); } };
}
/** Whether this desktop says how far it got (0277bfa0 on). One that doesn't: said so, whatever its `told` says. */
function tells(s: Awaited<ReturnType<typeof queued>>): boolean {
  if ("delivery" in s.seen().retro!) return true;
  assert.deepEqual([s.word(), s.sends()], ["submitted", 1]);
  assert.match(said(s.d), /are saved on .*Whether the message reached the Butler isn't said/);
  return false;
}

test("Retro, delivery: behind a long turn it waits, starts, and only the desktop's word that it was handed over counts", async () => {
  const s = await queued(), name = nameOf(s.seen())!;
  assert.equal(await s.d.sendRetro(s.seen()), false);
  if (tells(s)) {
    assert.match(said(s.d), /waits in its queue and hasn't gone yet/);
    assert.deepEqual([s.word(), s.d.getSnapshot().notice!.tone, (await s.turns()).length], ["waiting to go to the Butler", "plain", 1]);
    await s.again();
    assert.equal(s.word(), "waiting to go to the Butler");
    await at("over", s.on); await s.turns(2);
    await s.again();
    assert.equal(s.word(), "on its way to the Butler"); assert.match(said(s.d), /has started. Whether the message got there isn't known yet/);
    await at("handed", s.on);
    await s.again();
    assert.equal(s.word(), "handed to the Butler"); assert.match(said(s.d), /That doesn't say that it has read it or done anything with it/);
    await at("over", { ...s.on, how: "error" });
    await s.again();
    assert.equal(s.word(), "handed to the Butler", "what became of the turn is its chat's to say");
    const raw = await createButlerClient(s.p.link, HERE).sendRetro(s.id, name);
    assert.ok(raw.ok && raw.value.again && raw.value.delivery?.state === "delivered");
    assert.deepEqual([(await s.turns()).length, await s.decided(), s.sends()], [2, ["v2"], 2], "the raw one is this test's own, and got the first one's receipt");
  }
});

test("Retro, delivery: one that fails, or is lost, long after its receipt is said when the app looks again, and nothing goes again", async () => {
  for (const [how, why] of [["branch", /on another branch now/], ["gone", /folder/], ["paired", /device that sent it was paired again/]] as const) {
    const s = await queued();
    assert.equal(await s.d.sendRetro(s.seen()), false);
    if (!tells(s)) continue;
    await at("moved", { ...s.on, how });
    await at("over", s.on);
    await s.again();
    assert.equal(s.word(), "saved, but not sent", how);
    assert.match(said(s.d), why); assert.match(said(s.d), /didn't go, and won't by itself. Not sent: .*Your answers are saved/); assert.doesNotMatch(said(s.d), /tidy-|\/work/);
    assert.deepEqual([s.d.getSnapshot().notice!.tone, s.sends(), (await s.turns()).length, await s.decided()], ["warn", 1, 1, ["v2"]], how);
    if (how !== "branch") continue;
    // RETRY on the desktop's own screen is its own say, and it doesn't say how that went.
    await at("moved", { ...s.on, how: "main" }); await at("resend", s.on); await s.turns(2);
    await s.again();
    assert.equal(s.word(), "saved, not known to have arrived"); assert.equal(s.sends(), 1);
  }
  for (const how of ["interrupted", "error"]) {
    const s = await queued({ idle: true });
    assert.equal(await s.d.sendRetro(s.seen()), false);
    if (!tells(s)) continue;
    assert.equal(s.word(), "on its way to the Butler");
    await at("over", { ...s.on, how });
    await s.again();
    assert.equal(s.word(), "saved, not known to have arrived", how); assert.match(said(s.d), /isn't known whether the message reached the Butler/);
    assert.deepEqual([s.sends(), (await s.turns()).length], [1, 1]);
  }
});

test("Retro, delivery: after a lost answer the notice goes on with the Retro, by the desktop's own reads alone", async () => {
  for (const ends of ["handed", "fails"]) {
    const s = await queued();
    s.p.losing((r) => r.path.endsWith("retro/send"));
    assert.equal(await s.d.sendRetro(s.seen()), false);
    if (!("delivery" in s.seen().retro!)) continue;
    const agree = (word: string) => { const w = submittedWords(s.seen())!; assert.equal(w.word, word); assert.ok(said(s.d).includes(w.text), said(s.d)); assert.match(said(s.d), /^No answer came back.*sending Retro 1\. It shows as submitted now/); };
    agree("waiting to go to the Butler");
    if (ends === "fails") await at("moved", { ...s.on, how: "branch" });
    await at("over", s.on);
    if (ends === "handed") {
      await s.turns(2); await s.again(); agree("on its way to the Butler");
      await at("handed", s.on); await s.again(); agree("handed to the Butler");
    } else { await s.again(); agree("saved, but not sent"); assert.match(said(s.d), /on another branch now/); }
    assert.deepEqual([s.sends(), (await s.turns()).length, await s.decided()], [1, ends === "handed" ? 2 : 1, ["v2"]]);
    await at("level", { to: null }); await s.again();
    assert.deepEqual([s.seen(), said(s.d)], [undefined, "No answer came back. It isn't known whether this arrived: sending Retro 1."]);
    await at("level", { to: "admin" });
  }
});

test("Retro, delivery: a place that can't be made sure of refuses it with every draft kept, and once it can it goes", async () => {
  const s = await queued(), name = nameOf(s.seen()), items = JSON.stringify(s.seen().items);
  await at("moved", { ...s.on, how: "gone" });
  assert.equal(await s.d.sendRetro(s.seen()), false);
  if (s.seen().retro!.state === "submitted") return void tells(s);      // from before it looked
  assert.match(said(s.d), /^Nothing was sent. .* says: the folder the Butler works in is gone. Your answers stay drafts. It is still open.$/);
  assert.deepEqual([JSON.stringify(s.seen().items), nameOf(s.seen()), await s.decided(), (await s.turns()).length], [items, name, [], 1]);
  await at("moved", { ...s.on, how: "back" });
  assert.equal(await s.d.sendRetro(s.seen()), false);
  assert.equal(s.word(), "waiting to go to the Butler");
});

test("Retro, delivery: a next Retro doesn't stand in for it, and a phone that may no longer send isn't told", async () => {
  const s = await queued();
  await s.d.sendRetro(s.seen());
  if (!tells(s)) return;
  await at("level", { to: "work" });
  await s.again();
  assert.equal("delivery" in s.seen().retro!, false);
  assert.equal(s.word(), "submitted"); assert.match(said(s.d), /Whether the message reached the Butler isn't said/);
  await at("level", { to: "admin" });
  await s.again();
  assert.match(said(s.d), /waits in its queue/);
  await at("review", { butler_id: s.own, items: LOOK });
  await at("over", s.on); await s.turns(2);
  await s.again();
  assert.notEqual(s.seen().retro!.id, s.retroId); assert.equal(s.word(), undefined);
  assert.match(said(s.d), /^Your answers in Retro 1 .*has started/);
  await at("level", { to: null });
  await s.again();
  assert.deepEqual([s.d.getSnapshot().retro.value, s.d.getSnapshot().notice, s.sends()], [undefined, null, 1], "all of it goes");
  await at("level", { to: "admin" });
});

test("Retro, delivery: passed on to the Butler's own machine it goes at once or not at all", async () => {
  for (const idle of [false, true]) {
    const s = await queued({ far: true, idle });
    assert.equal(await s.d.sendRetro(s.seen()), false);
    if (!tells(s)) continue;
    if (!idle) {
      assert.equal(s.word(), "saved, but not sent"); assert.match(said(s.d), /came through another machine/);
      await at("over", s.on);
      assert.equal((await s.turns()).length, 1);
    } else {
      assert.equal(s.word(), "on its way to the Butler");
      await at("handed", s.on);
      await s.again();
      assert.equal(s.word(), "handed to the Butler");
    }
    assert.equal(s.sends(), 1);
  }
});

/** Runs once, right after the phone's last read before a write and before that write arrives. */
const between = (p: ReturnType<typeof phone>, last: string, then: () => Promise<unknown>): void => {
  let armed = true;
  p.after(async (r) => { if (armed && r.method === "GET" && r.path.startsWith(`/node/api/${last}`)) { armed = false; await then(); } });
};
const recsOf = (d: ButlerDesk) => d.getSnapshot().recs.value!.cards.flatMap((c) => c.rows);
const REC = { title: "Rec A", why: "because", brief: "do it", from_task: "#1" };

test("Board, access: a phone that made the Butler does on it what the desktop lets it, by the task's own id", async () => {
  for (const level of ["work", "run"]) {
    const id = await harbor({ origin: `node:${PHONE}` }), p = phone(), d = p.desk(id, true);
    await at("recommend", { butler_id: id, items: [REC, { ...REC, title: "Rec B" }] });
    await at("level", { to: level });
    await d.open();
    assert.equal(await d.setTask(row(d, 1), "cancelled"), true, said(d));
    assert.equal(await d.setTask(row(d, 1), "queued"), true, said(d));
    assert.equal(await d.setTask(row(d, 2), "done"), true, said(d));
    await d.load("recs");
    const [a, b] = recsOf(d);
    assert.equal(await d.noteRec(a!, "gently"), true, said(d));
    assert.equal(await d.dismissRec(b!, true), true, said(d));
    assert.equal(await d.dismissRec(recsOf(d).find((r) => r.id === b!.id)!, false), true, said(d));
    assert.equal(said(d), "Put back.");
    assert.equal(await d.startRecs([recsOf(d).find((r) => r.id === a!.id)!]), true, said(d));
    assert.equal(await d.startRetro("open"), true, said(d));
    await at("reviewed");
    assert.equal(await d.setPinned(true), true, said(d));
    assert.deepEqual([d.getSnapshot().board!.butler.pinned, said(d)], [true, "Pinned, on Studio."]);
    assert.equal(await d.setPinned(false), true, said(d));
    assert.equal((await p.find()).state, "not_granted", "the list of pins stays the desktop's");
  }
  await at("level", { to: "admin" });
});

test("Board, access: work beyond the desktop takes full access, also on a Butler this phone made", async () => {
  const id = await harbor({ origin: `node:${PHONE}` }), p = phone(), d = p.desk(id, true), raw = createButlerClient(p.link, HERE);
  const [far, near] = await at<string[]>("recommend", { butler_id: id, items: [REC, { ...REC, title: "Rec B" }] });
  await at("further", { butler_id: id, seq: 1, state: "failed", rec: far });
  await at("further", { butler_id: id, seq: 2, state: "waiting" });
  await d.open();
  assert.ok(mayTask(d.getSnapshot().access, row(d, 1), "queued"), "at full access");
  await at("level", { to: "run" });
  await d.open();
  await d.load("recs");
  const rec = (x: string) => recsOf(d).find((r) => r.id === x)!;
  assert.deepEqual([mayTask(d.getSnapshot().access, row(d, 1), "queued"), mayStart(d.getSnapshot().access, rec(far!)), mayStart(d.getSnapshot().access, rec(near!))], [false, false, true]);
  assert.deepEqual([await d.setTask(row(d, 1), "queued"), await d.startRecs([rec(near!), rec(far!)])], [false, false]);
  assert.deepEqual(p.writes(), []);
  // The desktop's own word on both, and on what the phone does offer.
  for (const got of [await raw.setTask(id, row(d, 1).id, row(d, 1).attempt, "queued"), await raw.startRecs(id, [far!])]) assert.equal(!got.ok && got.problem.kind, "not_found");
  assert.equal(await d.dismissRec(rec(far!), true), true, said(d));
  assert.equal(await d.setTask(row(d, 2), "cancelled"), true, said(d));

  // Its own turns run over there: then all of it does.
  await at("level", { to: "admin" });
  const away = await harbor({ origin: `node:${PHONE}`, far: true }, []), own = await at<string>("begin", { butler_id: away }), q = phone(), e = q.desk(away, true);
  await at("add", { butler_id: own, tasks: TASKS });
  await e.open();
  assert.equal(e.getSnapshot().access.act, true);
  const first = row(e, 1);
  for (const level of ["work", "run"]) {
    await at("level", { to: level });
    await e.open();
    const { board, access } = e.getSnapshot();
    // At "run" a desktop from f36f1f9c on doesn't even read on for it.
    if (level === "work" || board) assert.deepEqual([board!.tasks.length, access.why], [2, "level"], level);
    assert.deepEqual([access.act, access.pin], [false, false], level);
    assert.deepEqual([await e.setTask(first, "cancelled"), await e.startRetro("open"), await e.setPinned(true), q.writes()], [false, false, false, []]);
    const got = await createButlerClient(q.link, HERE).setTask(away, first.id, first.attempt, "cancelled");
    q.forget();
    assert.equal(!got.ok && got.problem.kind, "not_found", "the desktop says the same");
  }
  await at("level", { to: "admin" });
});

test("Board, access: turned down after the last look is no success, isn't sent again, and what is left is read anew", async () => {
  const acts: [string, string, (d: ButlerDesk) => Promise<boolean>][] = [
    ["cancel", "butler?", (d) => d.setTask(row(d, 1), "cancelled")], ["note", "butler/recs?", (d) => d.noteRec(recsOf(d)[0]!, "gently")], ["dismiss", "butler/recs?", (d) => d.dismissRec(recsOf(d)[0]!, true)],
    ["start", "butler/recs?", (d) => d.startRecs([recsOf(d)[0]!])], ["Retro", "butler/retro?", (d) => d.startRetro("open")], ["pin", "sessions/", (d) => d.setPinned(true)]];
  for (const [what, last, go] of acts) for (const how of ["level", "role"] as const) {
    if (what === "cancel" && how === "role") continue; // a former Butler's task can still be ended
    const id = await harbor(), p = phone(), d = p.desk(id);
    await at("recommend", { butler_id: id, items: [REC] });
    await d.open();
    await d.load("recs");
    between(p, last, () => (how === "level" ? at("level", { to: "work" }) : at("step_down", { butler_id: id })));
    assert.equal(await go(d), false, `${what} ${how}`);
    assert.match(said(d), how === "level" ? /^Not done\. .* turned it down/ : /^Not done\. This chat isn't a Butler/, `${what} ${how}`);
    assert.doesNotMatch(said(d), /too old|may yet arrive/);
    const { access, notice, board } = d.getSnapshot();
    assert.deepEqual([p.writes().length, access.act, notice!.tone, board!.tasks[0]!.state, board!.tasks.length, board!.butler.pinned], [1, false, "warn", "running", 2, false], `${what} ${how}`);
    assert.equal(await go(d), false);
    assert.equal(p.writes().length, 1, "and nothing more leaves");
  }
  // Run again takes the role, ending doesn't.
  const id = await harbor(), p = phone(), d = p.desk(id);
  await at("set_task", { butler_id: id, seq: 1, state: "cancelled" });
  await d.open();
  between(p, "butler?", () => at("step_down", { butler_id: id }));
  assert.equal(await d.setTask(row(d, 1), "queued"), false);
  assert.match(said(d), /^Not done\. This chat isn't a Butler.*shows #1 as cancelled\.$/);
  assert.deepEqual([p.writes(), d.getSnapshot().access.act], [["butler/attempt"], false]);
});

test("Board, access: a pin is said only when it shows, and losing the pairing leaves nothing", async () => {
  const id = await harbor(), p = phone(), d = p.desk(id);
  await d.open();
  p.after(async (r) => { if (r.path.endsWith("butler/pin")) await at("step_down", { butler_id: id }); });
  assert.equal(await d.setPinned(true), false, "taken, and gone with the role");
  assert.match(said(d), /took it, but it shows this chat as no Butler any more/);
  const lost = await harbor(), q = phone(), e = q.desk(lost);
  await e.open();
  between(q, "butler?", () => at("level", { to: null }));
  assert.equal(await e.setTask(row(e, 1), "cancelled"), false);
  assert.deepEqual([e.getSnapshot().board, e.getSnapshot().access.act, q.writes().length], [null, false, 1]);
  await at("level", { to: "admin" });

  // At "run" another's board can still be fetched there. That is no right to it here, and nor is not knowing.
  for (const how of ["run", "unknown"]) {
    const id_ = await harbor(), r = phone(), f = r.desk(id_);
    await at("recommend", { butler_id: id_, items: [REC] });
    await at("review", { butler_id: id_, items: LOOK });
    await f.open();
    for (const part of ["updates", "recs", "followups", "retro"] as const) { await f.load(part); assert.ok(f.getSnapshot()[part].value, part); }
    let off = false;
    r.after(async (q_) => {
      if (!off && q_.method === "GET" && q_.path.includes("butler/recs?")) { off = true; await at("level", { to: how === "run" ? "run" : "work" }); }
      else if (off && how === "unknown" && q_.method === "GET" && !q_.path.includes("butler")) return { status: 503, body: { error: "busy" } };
    });
    assert.equal(await f.dismissRec(recsOf(f)[0]!, true), false, how);
    const now = f.getSnapshot();
    assert.deepEqual([now.board, now.card, now.access.read, now.access.act, ...(["updates", "recs", "followups", "overlap", "retro"] as const).map((x) => now[x].value)], [null, null, false, false, undefined, undefined, undefined, undefined, undefined], how);
    assert.match(said(f), /^Not done/);
    const n = r.writes().length;
    assert.deepEqual([await f.setTask({ id: "x" } as Task, "cancelled"), r.writes().length, n], [false, 1, 1]);
    await at("level", { to: "admin" });
  }
});

test("Board, access: a role change that broke off halfway isn't called undone", async () => {
  const id = await harbor({ plain: true }, []), p = phone(), s = p.setup();
  const seen = await s.reviewRole(id, "butler");
  assert.ok(seen.ok, JSON.stringify(seen));
  // Its turns go to another machine as the change leaves. The desktop changes its own row, and that machine then says no.
  between(p, "automations", async () => { await at("send_away", { butler_id: id }); await at("begin", { butler_id: id }); await at("attic", { refusing: 400 }); });
  const got = await s.change(seen.value, { confirmed: true });
  await at("attic", { refusing: null });
  assert.equal(await at("is_butler", { butler_id: id }), true, "its row here did change");
  assert.deepEqual(got, { ok: true, value: { state: "unsure", now: null, answer: "error" } });
  assert.deepEqual(p.writes(), ["butler/elevate"]);

  // The change was made and the answer to it is an error.
  const two = await harbor({}, []), q = phone(), t = q.setup();
  let look = await t.reviewRole(two, "chat");
  // The desktop keeps its list for two seconds.
  for (let i = 0; i < 100 && !look.ok; i++) { await new Promise((ok) => setTimeout(ok, 100)); look = await t.reviewRole(two, "chat"); }
  assert.ok(look.ok, JSON.stringify(look));
  q.after(async (r) => (r.path.endsWith("butler/step-down") ? { status: 400, body: { error: "broke off" } } : undefined));
  assert.deepEqual(await t.change(look.value, { confirmed: true }), { ok: true, value: { state: "done", heard: false, now: "chat", open: 0, answer: "error" } });
  assert.deepEqual(q.writes(), ["butler/step-down"]);
});

/** A look at that chat's role, once the desktop's list, which it keeps for two seconds, has come round. */
async function looked(s: ReturnType<ReturnType<typeof phone>["setup"]>, id: string, to: "butler" | "chat") {
  let look = await s.reviewRole(id, to);
  for (let i = 0; i < 100 && !look.ok; i++) { await new Promise((ok) => setTimeout(ok, 100)); look = await s.reviewRole(id, to); }
  assert.ok(look.ok, JSON.stringify(look));
  return look.value;
}
const YES = { confirmed: true } as const;

test("Role: moved to an ordinary chat elsewhere before it lands, nothing is called unchanged or done, either way", async () => {
  for (const to of ["butler", "chat"] as const) for (const how of ["refused", "offline", "lost", "taken"] as const) {
    const id = await harbor({ plain: to === "butler" }, []), p = phone(), s = p.setup(), look = await looked(s, id, to), what = `${to} ${how}`;
    between(p, "automations", async () => { await at("send_away", { butler_id: id }); await at("begin", { butler_id: id, plain: true }); await at("attic", { refusing: how === "offline" ? 0 : how === "taken" ? null : 400 }); });
    if (how === "lost") p.losing((r) => r.method === "POST");
    const got = await s.change(look, YES);
    await at("attic", { refusing: null });
    assert.equal(await at("is_butler", { butler_id: id }), to === "butler", `${what}: its row here did change`);
    if (how !== "taken") assert.equal(await p.role(id), "none", `${what}: and the board, that machine's, is empty and names no chat`);
    assert.ok(got.ok, what);
    assert.deepEqual([got.value.state, got.value.now, got.value.answer], ["unsure", null, how === "lost" ? undefined : how === "taken" ? "unclear" : "error"], what);
    assert.equal(p.writes().length, 1, what);
  }
});

test("Role: a Butler elsewhere, another chat's board or row, and a row that can't be read prove nothing", async () => {
  const id = await harbor({}, []), p = phone(), s = p.setup(), look = await looked(s, id, "chat");
  between(p, "automations", async () => { await at("send_away", { butler_id: id }); await at("begin", { butler_id: id }); await at("attic", { refusing: 409 }); });
  const got = await s.change(look, YES);
  await at("attic", { refusing: null });
  assert.deepEqual(got, { ok: true, value: { state: "unsure", now: null, answer: "error" } });

  type B = { session: object };
  for (const [what, path, body] of [
    ["another chat's row", "sessions/", (b: unknown) => ({ ...(b as B), session: { ...(b as B).session, id: "other" } })], ["a row that is elsewhere now", "sessions/", (b: unknown) => ({ ...(b as B), session: { ...(b as B).session, node: `{"id": "${OTHER}"}` } })],
    ["a row that doesn't say", "sessions/", (b: unknown) => ({ ...(b as B), session: { ...(b as B).session, butler: undefined } })], ["a row that says it is one", "sessions/", (b: unknown) => ({ ...(b as B), session: { ...(b as B).session, butler: '{"since": 1}' } })],
    ["another chat's board", "butler?", () => ({ butler: { id: "other", since: null }, tasks: [] })],
  ] as const) {
    const x = await harbor({ plain: true }, []), q = phone(), t = q.setup(), seen = await looked(t, x, "butler");
    let sent = false;
    // Turned down before anything changed, which a proven row would let the phone say.
    q.after(async (r, b) => {
      if (r.method === "POST") { sent = true; await at("step_down", { butler_id: x }); return { status: 400, body: { error: "no" } }; }
      return sent && r.path.startsWith(`/node/api/${path}`) ? { body: body(b) } : undefined;
    });
    assert.deepEqual(await t.change(seen, YES), { ok: true, value: { state: "unsure", now: null, answer: "error" } }, what);
    assert.deepEqual(q.writes(), ["butler/elevate"], what);
  }
});

test("Role: a real change, a real refusal, an error after the change and a lost reply each say what they are", async () => {
  for (const to of ["butler", "chat"] as const) for (const how of ["done", "refused", "error", "lost", "late"] as const) {
    const id = await harbor({ plain: to === "butler" }, []), p = phone(), s = p.setup(), look = await looked(s, id, to), what = `${to} ${how}`, was = to === "butler" ? "chat" : "butler";
    if (how === "lost") p.losing((r) => r.method === "POST");
    if (how === "error" || how === "refused") p.after(async (r) => {
      if (r.method !== "POST") return;
      if (how === "refused") await at("role", { butler_id: id, to: was });
      return { status: how === "error" ? 500 : 400, body: { error: "no" } };
    });
    if (how === "late") between(p, "automations", () => at("level", { to: "work" }));
    const got = await s.change(look, YES);
    await at("level", { to: "admin" });
    if (how === "refused") assert.deepEqual([!got.ok && got.problem.kind, !got.ok && got.problem.kind === "invalid" && got.problem.message], ["invalid", "That desktop doesn't take this change for this chat. Nothing was changed."], what);
    else if (how === "late") assert.ok(!got.ok && ["access", "not_found"].includes(got.problem.kind), JSON.stringify(got));
    else assert.deepEqual(got, { ok: true, value: { state: "done", heard: how === "done", now: to, open: 0, ...(how === "error" ? { answer: "error" } : {}) } }, what);
    assert.equal(p.writes().length, 1, what);
    assert.equal(await at("is_butler", { butler_id: id }), (how === "refused" || how === "late") === (to === "chat"), what);
  }
});

test("Brief: the board has the words a task was filed with, cut, and none of what Mystical tells the agent", async () => {
  const id = await harbor({}, []), p = phone(), d = p.desk(id), brief = "## Paint\n\nUse **two** coats, says `KEEPER`.", long = `${brief} ${"word ".repeat(100)}NEVER-SENT`;
  await at("lock", { butler_id: id, name: "shop-paint", note: "LOCK-WORD" });
  await at("add", { butler_id: id, tasks: [{ title: "Quay", brief }, { title: "Pier", brief: long }] });
  const whole = await at<string>("prompt", { butler_id: id, seq: 1 });
  assert.ok(whole.includes(brief) && /\[mystical\] A Butler chat started/.test(whole) && /LOCK-WORD/.test(whole));
  await d.open();
  assert.deepEqual([briefOf(row(d, 1)), briefOf(row(d, 2))], [{ text: brief }, { text: long.slice(0, 400).trimEnd(), cut: true }]);
  assert.doesNotMatch(JSON.stringify(d.getSnapshot().board!.tasks), /\[mystical\]|LOCK-WORD|NEVER-SENT/);
  assert.deepEqual(p.writes(), []);
});

test("Pin, copy: at full access a confirmed one is pinned on this desktop only, and nothing else of it can be done", async () => {
  await at("level", { to: "admin" });
  const id = await at<string>("copy", { machine: OTHER, butler: true }), far = await at<string>("over_there", { sid: id }), p = phone(), d = p.desk(id), before = (await at<unknown[]>("passed_on")).length;
  await at("add", { butler_id: far, tasks: TASKS });
  await d.open();
  const { access, board } = d.getSnapshot();
  assert.deepEqual([board!.butler.id, board!.tasks.length, access.act, access.answer, access.pin, access.why], [id, 2, false, false, true, "other_machine"], said(d));
  assert.equal(await d.setPinned(true), true, said(d));
  const pins = await p.find();
  assert.ok(pins.state === "listed" && pins.pins.some((x) => x.id === id));
  assert.equal(await d.setPinned(false), true, said(d));
  assert.equal(d.getSnapshot().board!.butler.pinned, false);
  assert.deepEqual([await d.setTask(row(d, 1), "cancelled"), await d.startRetro("open")], [false, false]);
  assert.deepEqual(p.writes(), ["butler/pin", "butler/pin"]);
  const over = (await at<[string, string][]>("passed_on")).slice(before);
  assert.ok(over.length && over.every(([m]) => m === "GET"), "nothing but reads went to its machine");
  // Lower access: read at most, no pin.
  for (const level of ["work", "run"]) {
    await at("level", { to: level });
    assert.equal(await d.setPinned(true), false, level);
    await d.open();
    assert.deepEqual([d.getSnapshot().access.pin, await d.setPinned(true), p.writes().length], [false, false, 2], level);
  }
  await at("level", { to: "admin" });
});

test("Pin, copy: unmarked, stepped down over there, offline or not vouched for, nothing leaves", async () => {
  const opened = async (butler = true) => { await at("level", { to: "admin" }); const id = await at<string>("copy", { machine: OTHER, butler }), p = phone(), d = p.desk(id); await d.open(); return { id, p, d }; };
  const none = async ({ p, d }: Awaited<ReturnType<typeof opened>>, what: string) => { assert.equal(await d.setPinned(true), false, what); assert.deepEqual([d.getSnapshot().link === "online" && d.getSnapshot().access.pin, p.writes()], [false, []], what); };
  await none(await opened(false), "an ordinary chat's copy");
  const old = await opened();
  assert.equal(old.d.getSnapshot().access.pin, true);
  await at("step_down", { butler_id: await at("over_there", { sid: old.id }) });
  await none(old, "its row here is behind");
  for (const [what, path, body] of [
    ["no mark", "sessions/", (b: { session: object }) => ({ body: { ...b, session: { ...b.session, butler: null } } })], ["another mark", "sessions/", (b: { session: object }) => ({ body: { ...b, session: { ...b.session, butler: '{"since": null}' } } })],
    ["another Butler's board", "butler?", (b: { butler: object }) => ({ body: { ...b, butler: { ...b.butler, id: "other" } } })], ["its machine offline", "butler?", () => ({ status: 503, body: { error: "gone", offline: true } })],
  ] as const) {
    const x = await opened();
    x.p.after(async (r, b) => (r.path.startsWith(`/node/api/${path}`) ? (body as (b: unknown) => object)(b) : undefined));
    await none(x, what);
  }
  // The mark and the access go right after the last look: refused, said so, and not sent again.
  for (const how of ["mark", "level"] as const) {
    const x = await opened();
    between(x.p, "butler?", () => (how === "mark" ? at("role", { butler_id: x.id, to: "chat" }) : at("level", { to: "work" })));
    assert.equal(await x.d.setPinned(true), false, how);
    assert.match(said(x.d), /^Not done/, how);
    assert.deepEqual([x.p.writes(), x.d.getSnapshot().access.pin], [["butler/pin"], false], how);
  }
  await at("level", { to: "admin" });
});

test("Pin, made here: below full access only for the phone that made it, and said only when it shows", async () => {
  for (const level of ["work", "run"]) {
    const id = await harbor({ origin: `node:${PHONE}` }), theirs = await harbor({ origin: `node:${OTHER}` }), own = await harbor(), old = await harbor({ origin: `node:${PHONE}` });
    await at("level", { to: level });
    for (const x of [theirs, own]) {
      const p = phone(), d = p.desk(x, true);
      await d.open();
      assert.deepEqual([d.getSnapshot().access.pin, await d.setPinned(true), p.writes()], [false, false, []], level);
    }
    const p = phone(), d = p.desk(id, true);
    await d.open();
    p.losing((r) => r.method === "POST");
    assert.equal(await d.setPinned(true), false);
    assert.match(said(d), /isn't known.*is pinned now/);
    p.after(async (r) => { if (r.method === "POST") await at("step_down", { butler_id: id }); });
    assert.equal(await d.setPinned(false), false, "taken, and gone with the role");
    assert.match(said(d), /took it, but it shows this chat as no Butler any more/);
    assert.deepEqual([d.getSnapshot().access.pin, p.writes().length], [false, 2]);
    // Read as a Butler, and none by the tap.
    const q = phone(), e = q.desk(old, true);
    await e.open();
    assert.equal(e.getSnapshot().access.pin, true);
    await at("step_down", { butler_id: old });
    assert.deepEqual([await e.setPinned(true), q.writes(), e.getSnapshot().access.pin], [false, [], false], level);
  }
  // Not begun elsewhere: no board of its own, so no proof.
  const far = await harbor({ origin: `node:${PHONE}`, far: true }, []), p = phone(), d = p.desk(far, true);
  for (const level of ["work", "run"]) { await at("level", { to: level }); await d.open(); assert.deepEqual([d.getSnapshot().access.pin, await d.setPinned(true), p.writes()], [false, false, []], level); }
  await at("level", { to: "admin" });
});

// ── One attempt of a task: Cancel, Mark done and Run again on the desktop's own handlers ──

const FULL = Array.from({ length: 7 }, (_, i) => ({ title: `Quay ${i + 1}`, brief: "Paint it" }));
const stateOf = (d: ButlerDesk, seq: number) => row(d, seq).state;

test("Attempt: each acts once on the attempt that was read, and Run again gives it another", async () => {
  for (const far of [false, true]) {
    const id = await harbor(far ? { far: true } : {}, far ? [] : TASKS), own = far ? await at<string>("begin", { butler_id: id }) : id, p = phone(), d = p.desk(id), on = { butler_id: own };
    if (far) await at("add", { ...on, tasks: TASKS });
    await d.open();
    const first = row(d, 1), begins = () => at<number>("begins", { ...on, seq: 1 });
    assert.ok(first.attempt); assert.equal(await begins(), 1);
    assert.equal(await d.setTask(first, "cancelled"), true, said(d)); assert.equal(said(d), "#1 cancelled.");
    const over = row(d, 1);
    assert.deepEqual([over.state, over.attempt], ["cancelled", first.attempt], "ended, it is the same attempt");
    // Two taps, a second phone's as well, and that very request once more: one new attempt, one start.
    const q = phone(), e = q.desk(id);
    await e.open();
    const other = row(e, 1);
    assert.deepEqual(await Promise.all([d.setTask(over, "queued"), d.setTask(over, "queued")]), [true, false], said(d));
    assert.equal(said(d), "#1 queued to run again."); assert.notEqual(row(d, 1).attempt, first.attempt);
    assert.equal(await e.setTask(other, "queued"), false); assert.match(said(e), /set to work again since you read it, so nothing was sent/);
    const raw = createButlerClient(p.link, HERE), twice = await raw.setTask(id, over.id, over.attempt, "queued");
    assert.equal(!twice.ok && twice.problem.kind, "stale", JSON.stringify(twice));
    assert.deepEqual([await begins(), p.writes(), q.writes()], [2, ["butler/attempt", "butler/attempt", "butler/attempt"], []], far ? "far" : "here");
    assert.equal(await d.setTask(row(d, 2), "done"), true, said(d)); assert.equal(stateOf(d, 2), "done");
  }
});

test("Attempt: a Cancel, a Done or a Run again that lands after someone else's leaves the new attempt and what waits for it", async () => {
  for (const far of [false, true]) for (const to of ["cancelled", "done", "queued"] as const) {
    const id = await harbor(far ? { far: true } : {}, far ? [] : TASKS), own = far ? await at<string>("begin", { butler_id: id }) : id, p = phone(), d = p.desk(id), on = { butler_id: own, seq: 1 };
    if (far) await at("add", { butler_id: own, tasks: TASKS });
    if (to === "queued") await at("set_task", { ...on, state: "failed" });
    await d.open();
    const seen = row(d, 1);
    between(p, "butler?", async () => { if (to !== "queued") await at("set_task", { ...on, state: "cancelled" }); await at("set_task", { ...on, state: "queued" }); if (to === "queued") await at("set_task", { ...on, state: "failed" }); });
    assert.equal(await d.setTask(seen, to), false);
    assert.match(said(d), /^Nothing was changed: it isn't what you saw any more.*#1 was set to work again since you read it, and the board shows it as \w+ now\..*Check the task again\.$/, `${to} ${far}`);
    const now = row(d, 1);
    assert.deepEqual([now.state, now.attempt !== seen.attempt, p.writes(), await at("begins", on)], [to === "queued" ? "failed" : "running", true, ["butler/attempt"], 2], `${to} ${far}`);
  }
  // Someone cancelled it as the Done left. A Done on that would have let #2 start.
  const id = await harbor({}, []), p = phone(), d = p.desk(id);
  await at("add", { butler_id: id, tasks: [{ title: "Quay", brief: "x" }, { title: "Pier", brief: "y", after: 1 }] });
  await d.open();
  assert.equal(stateOf(d, 2), "waiting");
  between(p, "butler?", () => at("set_task", { butler_id: id, seq: 1, state: "cancelled" }));
  assert.equal(await d.setTask(row(d, 1), "done"), false);
  assert.match(said(d), /^Nothing was changed.*The board shows #1 as cancelled\.$/);
  assert.deepEqual([stateOf(d, 1), stateOf(d, 2), await at("begins", { butler_id: id, seq: 2 })], ["cancelled", "waiting", 0]);
});

test("Attempt: a message that wakes a finished task voids the tap for how it stood, and a fresh one acts", async () => {
  for (const [end, to] of [["failed", "queued"], ["done", "done"]] as const) for (const late of [false, true]) {
    const id = await harbor({}, TASKS), p = phone(), d = p.desk(id), on = { butler_id: id, seq: 1 }, wake = () => at("tell", { ...on, text: "One more thing" });
    // Its turn is over: words to one that still runs go into that, and wake nothing.
    const ends = async () => { await at("finish", { ...on, result: "That's all." }); await at("set_task", { ...on, state: end }); };
    if (end === "failed") await ends();
    await d.open();
    const seen = row(d, 1), name = seen.attempt!;
    const then = async () => { if (end === "done") await ends(); await wake(); };
    if (late) between(p, "butler?", then); else await then();
    assert.equal(await d.setTask(seen, to), false);
    assert.match(said(d), late ? /^Nothing was changed: .*#1 was set to work again since you read it, and the board shows it as running now\..*Check the task again\.$/ : /^#1 was set to work again since you read it, so nothing was sent\. Check the task again\.$/, `${end} ${late}`);
    const now = row(d, 1);
    assert.deepEqual([now.state, now.session, now.attempt!.startsWith(`${name}.`), p.writes().length], ["running", seen.session, true, late ? 1 : 0], `${end} ${late}`);
    assert.equal(await d.setTask(now, "cancelled"), true, said(d));
    assert.deepEqual([stateOf(d, 1), row(d, 1).attempt, p.writes().length], ["cancelled", now.attempt, late ? 2 : 1]);
  }
});

test("Attempt: one that never began is told from the next, and may begin under a Cancel", async () => {
  const id = await harbor({}, FULL), p = phone(), d = p.desk(id), last = { butler_id: id, seq: 7 };
  await d.open();
  const seen = row(d, 7);
  assert.deepEqual([seen.state, seen.session], ["queued", null]);
  await at("set_task", { ...last, state: "cancelled" }); await at("set_task", { ...last, state: "queued" });
  await d.open();
  const next = row(d, 7);
  assert.deepEqual({ ...next, attempt: seen.attempt, updated: seen.updated }, seen, "but for when it changed, only the attempt differs");
  assert.equal(await d.setTask(seen, "cancelled"), false); assert.match(said(d), /^#7 was set to work again since you read it, so nothing was sent/);
  assert.deepEqual(p.writes(), []);
  between(p, "butler?", () => at("set_task", { butler_id: id, seq: 1, state: "done" }));       // a slot frees as the Cancel leaves
  assert.equal(await d.setTask(next, "cancelled"), true, said(d));
  assert.deepEqual([stateOf(d, 7), row(d, 7).attempt, !!row(d, 7).session, p.writes()], ["cancelled", next.attempt, true, ["butler/attempt"]]);
});

test("Attempt: access lost as it leaves, an answer lost here or beyond, and an owner without the route: one try, and said as it is", async () => {
  const id = await harbor(), p = phone(), d = p.desk(id);
  await d.open();
  between(p, "butler?", () => at("level", { to: "work" }));
  assert.equal(await d.setTask(row(d, 1), "cancelled"), false);
  assert.match(said(d), /^Not done\. .* turned it down/); assert.deepEqual([stateOf(d, 1), d.getSnapshot().access.act], ["running", false]);
  await at("level", { to: "admin" }); await d.open();
  p.losing((r) => r.path.endsWith("butler/attempt"));
  assert.equal(await d.setTask(row(d, 1), "cancelled"), false);
  assert.match(said(d), /isn't known whether this arrived.*The board shows #1 as cancelled now/); assert.deepEqual([p.writes().length, stateOf(d, 1)], [2, "cancelled"]);

  const away = await harbor({ far: true }, []), own = await at<string>("begin", { butler_id: away }), q = phone(), e = q.desk(away);
  await at("add", { butler_id: own, tasks: TASKS });
  await e.open();
  for (const [how, words, n] of [[{ refusing: 401 }, /^Not done\. The Butler's own machine turned this desktop down/, 1], [{ refusing: 495 }, /^Not done\. The Butler's own machine turned this desktop down/, 2],
    [{ refusing: 0 }, /isn't known whether this arrived.*still shows #1 as running. The first try may yet arrive/, 3], [{ refusing: null, losing: true }, /isn't known whether this arrived.*The board shows #1 as cancelled now/, 4]] as const) {
    await at("attic", how);
    assert.equal(await e.setTask(row(e, 1), "cancelled"), false);
    await at("attic", { refusing: null });
    assert.match(said(e), words, JSON.stringify(how)); assert.equal(q.writes().length, n);
    assert.equal(stateOf(e, 1), n === 4 ? "cancelled" : "running");
    assert.equal(e.getSnapshot().link, "online");
  }
});

test("Attempt, older: a desktop or an owner that names none gets none of the three, and keeps its other controls", async () => {
  for (const far of [false, true]) {
    const id = await harbor(far ? { far: true } : {}, far ? [] : TASKS), own = far ? await at<string>("begin", { butler_id: id }) : id, p = phone(), d = p.desk(id);
    if (far) await at("add", { butler_id: own, tasks: TASKS });
    // On one that names it, take it off, as a relay passes on what an older owner said.
    p.after(async (q, body) => { const b = body as { tasks?: Record<string, unknown>[] }; if (q.path.includes("api/butler?") && b.tasks) return { body: { ...b, tasks: b.tasks.map(({ attempt: _, ...t }) => t) } }; });
    await at("set_task", { butler_id: own, seq: 2, state: "failed" });
    await d.open();
    for (const [seq, to] of [[1, "cancelled"], [1, "done"], [2, "queued"]] as const) { assert.equal(await d.setTask(row(d, seq), to), false); assert.match(said(d), /^Nothing was sent.*use the desktop/); }
    assert.deepEqual([p.writes(), stateOf(d, 1), stateOf(d, 2)], [[], "running", "failed"]);
    assert.equal(await d.setPinned(true), true, said(d)); assert.equal(await d.setPinned(false), true);
  }
});
