/**
 * node --test contract/butler/runReads.check.ts — what a phone at "run" may read of a Butler that works on another machine.
 *
 * Against the bridge's own code, as real.check.ts, with real_desktop.py. What is expected is said from outside and never
 * taken from the answer: a desktop that read on by mistake would else pass as an older one.
 *
 *   BUTLER_DESKTOP     another checkout to hold the phone against. Then BUTLER_RUN_READS has to be said too.
 *   BUTLER_RUN_READS   "refused": from f36f1f9c on, e2b8b040 included. "read": before it, as the bridge of this checkout is.
 *
 * When this checkout's own bridge gets that rule, OWN below has to change with it.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { createMystical, type LinkRequest, type NodeLink, type NodePairing } from "../../shared/node/index.ts";
import { createButlerClient, createButlerDesk, mayTask, type ButlerDesk, type Task } from "../../shared/butler/index.ts";

const OWN = "read", desktop = process.env.BUTLER_DESKTOP, reads = process.env.BUTLER_RUN_READS ?? (desktop ? "" : OWN);
if (reads !== "refused" && reads !== "read") throw new Error('BUTLER_RUN_READS has to say "refused" or "read" for that desktop.');

const HERE = "5d".repeat(16), PHONE = "f0".repeat(16), OTHER = "0e".repeat(16);
const py = spawn("python3", ["-B", fileURLToPath(new URL("real_desktop.py", import.meta.url)), ...(desktop ? [desktop] : [])], { stdio: ["pipe", "pipe", "pipe"] });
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
interface Answer { status: number; body: { error?: string; tasks?: unknown[] } | null }
const ask = (path: string) => at<Answer>("ask", { method: "GET", path: `/node/api/${path}` });
const crossed = async () => (await at<unknown[]>("passed_on")).length;

function phone() {
  const writes: string[] = [];
  const link: NodeLink = { async request(r: LinkRequest) {
    if (r.method === "POST") writes.push(r.path.replace("/node/api/", ""));
    return at<{ status: number; body: unknown }>("ask", { method: r.method, path: r.path, body: r.body ?? null });
  } };
  const app = createMystical({ link, pairing: { self: async () => ({ deviceId: PHONE }) } as unknown as NodePairing });
  const clock = { now: () => Date.now(), sleep: () => new Promise<void>(() => {}) };
  return { writes, desk: (chatId: string, madeHere = false) => createButlerDesk({ desktop: app.desktop(HERE), butler: createButlerClient(link, HERE), deviceId: PHONE, chatId, madeHere: () => madeHere, clock }) };
}
const TASKS = [{ title: "Publish", brief: "Ship it" }, { title: "Colours", brief: "Pick" }], PARTS = ["updates", "recs", "followups", "overlap", "retro"] as const;
/** What the desktop answers a phone about a chat that isn't its to read. An error of its own, a machine that doesn't answer or an unknown route says something else. */
const REFUSED: Answer = { status: 404, body: { error: "not found" } };
const routes = (id: string) => ["butler", "butler/updates", "butler/recs", "butler/followups", "butler/retro"].map((x) => `${x}?session=${id}`);

/** A Butler this phone made that works on another machine, one made at the desktop, and a copy of one over there. Each with its board there. */
async function away(kind: "made by this phone" | "made at the desktop" | "a copy") {
  await at("level", { to: "admin" });
  await at("switch", { to: true });
  const id = kind === "a copy" ? await at<string>("copy", { machine: OTHER, butler: true }) : await at<string>("make", { far: true, origin: kind === "made by this phone" ? `node:${PHONE}` : "dashboard" });
  const there = kind === "a copy" ? await at<string>("over_there", { sid: id }) : await at<string>("begin", { butler_id: id });
  await at("add", { butler_id: there, tasks: TASKS });
  return id;
}
/** One that works on this desktop, made by this phone: at "run" its board is still this phone's. So the desktop is there, and answers. */
async function near() {
  await at("level", { to: "admin" });
  const id = await at<string>("make", { origin: `node:${PHONE}` });
  await at("add", { butler_id: id, tasks: TASKS });
  return id;
}
const whole = async (id: string, what: string) => { const got = await ask(`butler?session=${id}`); assert.deepEqual([got.status, got.body?.tasks?.length], [200, 2], what); };
async function nothingLeft(d: ButlerDesk, was: Task, writes: string[], what: string) {
  const s = d.getSnapshot(), had = writes.length;
  assert.deepEqual([s.board, s.card, s.readAt, s.elsewhere, s.runsOn, ...PARTS.map((p) => s[p].value)], [null, null, null, false, null, ...PARTS.map(() => undefined)], `${what}: contents`);
  assert.deepEqual([s.access.read, s.access.act, s.access.answer, s.access.pin, s.access.private, mayTask(s.access, was, "cancelled")], [false, false, false, false, false, false], `${what}: rights`);
  assert.deepEqual([await d.setTask(was, "cancelled"), await d.startRetro("open"), await d.setPinned(true), writes.length], [false, false, false, had], `${what}: controls`);
  assert.equal(d.getSnapshot().board, null, `${what}: and pressing them brings nothing back`);
}

if (reads === "refused") for (const kind of ["made by this phone", "made at the desktop", "a copy"] as const) {
  test(`Run reads: a Butler on another machine, ${kind}: read at full access, refused at run, and nothing of it stays on the phone`, async () => {
    const mine = await near(), id = await away(kind), p = phone(), d = p.desk(id, kind === "made by this phone");
    await whole(id, "at full access");
    await d.open();
    // A copy's follow-ups are left alone at every access: the phone shows no private part of one.
    assert.equal(d.getSnapshot().access.private, kind !== "a copy");
    for (const part of ["updates", "recs", "followups", "retro"] as const) { await d.load(part); assert.equal(!!d.getSnapshot()[part].value, part !== "followups" || kind !== "a copy", part); }
    const was = d.getSnapshot().board!.tasks[0]!;
    assert.equal(d.getSnapshot().board!.tasks.length, 2);

    await at("level", { to: "run" });
    const before = await crossed();
    for (const route of routes(id)) assert.deepEqual(await ask(route), REFUSED, route);
    assert.equal(await crossed(), before, "refused on this desktop: its machine wasn't asked, so it isn't one that didn't answer");
    await whole(mine, "at the same moment this desktop answers for a Butler of its own");
    // The open screen's next look, then one opened at "run".
    await d.open();
    await nothingLeft(d, was, p.writes, "the open board");
    const q = phone(), e = q.desk(id, kind === "made by this phone");
    await e.open();
    await nothingLeft(e, was, q.writes, "opened at run");
    assert.equal(await crossed(), before, "nothing was asked of its machine for the phone either");

    // It was the access: with it back, the same request is answered.
    await at("level", { to: "admin" });
    await whole(id, "at full access again");
  });
}
else test("Run reads: a desktop from before the rule still reads on to another machine, and the phone offers nothing on it", async () => {
  const id = await away("made by this phone"), p = phone(), d = p.desk(id, true);
  await at("level", { to: "run" });
  await whole(id, "read on, as such a desktop does");
  await d.open();
  const { access, board } = d.getSnapshot();
  assert.deepEqual([access.act, access.pin, board && mayTask(access, board.tasks[0]!, "cancelled")], [false, false, false]);
  await at("level", { to: "admin" });
});

test("Run reads: an answer begun on a Butler of the desktop's goes with the access", async () => {
  await at("level", { to: "admin" });
  const id = await at<string>("make"), p = phone(), d = p.desk(id);
  await at("add", { butler_id: id, tasks: TASKS });
  await at("card", { butler_id: id, seq: 1, rid: "req-1" });
  await d.open();
  const was = d.getSnapshot().board!.tasks.find((t) => t.seq === 1)!;
  await d.openCard(was, was.cards[0]!);
  const { key } = d.getSnapshot().card!;
  d.keepDraft(key, { say: "Not on a Friday", picks: [] });
  assert.ok(d.draftOf(key));
  await at("level", { to: "run" });
  assert.deepEqual([(await d.answerPermission(key, "deny", "Not on a Friday")), d.getSnapshot().card, d.draftOf(key), p.writes], [false, null, null, []]);
  await d.open();
  assert.deepEqual([d.getSnapshot().card, d.draftOf(key), d.getSnapshot().access.answer, p.writes], [null, null, false, []]);
  await at("level", { to: "admin" });
});

test("Run reads: the pin stays for the phone that made a Butler here, and for a copy at full access", async () => {
  const id = await near(), p = phone(), d = p.desk(id, true);
  await at("level", { to: "run" });
  await d.open();
  assert.deepEqual([d.getSnapshot().board!.tasks.length, d.getSnapshot().access.pin, await d.setPinned(true), d.getSnapshot().board!.butler.pinned], [2, true, true, true]);
  const far = await away("a copy"), q = phone(), e = q.desk(far);
  await e.open();
  assert.deepEqual([e.getSnapshot().access.pin, await e.setPinned(true), e.getSnapshot().board!.butler.pinned], [true, true, true]);
  assert.deepEqual([p.writes, q.writes], [["butler/pin"], ["butler/pin"]]);
});
