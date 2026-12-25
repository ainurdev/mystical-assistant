/**
 * node --test contract/chatCopyMove/chatCopyMove.check.ts
 *
 * answers.json is the independent side: real_answers.py got it from the real handlers. The rest is behaviour on the mock,
 * through the app's own objects, by an id each (M01…) for the report.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { copyTitle, createChatMover, WORKTREE_MOVE, type CopyMoveAction, type CopyMoveOutcome, type CopyMoveResult } from "../../shared/chatCopyMove/index.ts";
import type { ChatManager } from "../../shared/chatManagement/index.ts";
import { createDesktopClient, createMystical, type LinkRequest, type NodeLink } from "../../shared/node/index.ts";
import { createProjectsClient, pinWorktrees } from "../../shared/projects/index.ts";
import { createSessions, type KeyValue } from "../../shared/sessions/index.ts";
import { createCopyMove } from "../../mobile/src/chatCopyMove/copyMove.ts";
import { createManagement } from "../../mobile/src/chatManagement/manage.ts";
import { createTrays } from "../../mobile/src/controls/tray.ts";
import { addChatManagement } from "../chatManagement/mock.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { createProjectsDemo } from "../projects/mock.ts";
import { demoCopyMove, GONE_CHAT, GONE_PROJECT } from "./mock.ts";

interface Said { name: string; method: "GET" | "POST"; path: string; sent?: unknown; status: number; body: Record<string, any> }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };

const YES = { confirmed: true } as const, COPY: CopyMoveAction = { do: "copy" }, MOVE: CopyMoveAction = { do: "move", to: "/notes" };
const CHAT = IDS.shortChat, BASE = "/home/you/work";
const val = <T>(r: { ok: true; value: T } | { ok: false; problem: unknown }): T => { assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.problem)); return r.value; };
const kind = (r: { ok: true } | { ok: false; problem: { kind: string } }) => (r.ok ? "ok" : r.problem.kind);
const reasons = (r: CopyMoveResult<unknown>) => (!r.ok && r.problem.kind === "held" ? r.problem.reasons.join("\n") : `not held: ${kind(r)}`);

/** An open chat polls on the real clock: one that a failed check leaves open would keep this file running for good. */
const opened: { suspend(): Promise<void> }[] = [];
afterEach(async () => { await Promise.all(opened.splice(0).map((s) => s.suspend())); });

/** The app's own parts in its own order, on the mock. */
function demo() {
  const clock = manualClock(), { world, projects } = createProjectsDemo({ clock, latencyMs: 0 }), managed = addChatManagement(world), desks = demoCopyMove(world, projects);
  const kept = new Map<string, string>(), trays = createTrays();
  const storage: KeyValue = { getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => { kept.set(k, v); }, removeItem: async (k) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] };
  const pins = pinWorktrees(world.link, storage), app = createMystical({ link: pins.link, pairing: world.pairing }), sessions = createSessions({ app, storage });
  const files = (n: string, c: string) => trays.of(n, c).get(), manage = createManagement({ app, link: pins.link, sessions, storage, files });
  opened.push(sessions);
  const moves = createCopyMove({ app, link: pins.link, pins, manage, sessions, files });
  // Opening a chat asks for its run settings with a POST that names the chat only, and changes nothing.
  const reads = (r: LinkRequest) => r.path.endsWith("/session/settings") && Object.keys(r.body as object).join() === "session_id";
  const posts = () => world.traffic.filter((r) => r.method === "POST" && !reads(r)).map((r) => [r.path.replace("/node/api/", ""), r.body]);
  return { world, clock, app, pins, sessions, trays, manage, moves, posts, kept, studio: moves.at(IDS.studio), desk: world.desktop(IDS.studio), there: desks.get(IDS.studio)!, held: managed.get(IDS.studio)!, places: projects.get(IDS.studio)! };
}
type Demo = ReturnType<typeof demo>;
const once = async (d: Demo, id: string, a: CopyMoveAction): Promise<CopyMoveOutcome> => val(await d.studio.confirm(val(await d.studio.review(id, a)), YES));

test("M01 the real desktop answers as the client and the mock have it", async () => {
  /** The recorded chat, whatever is asked first, and the recorded answer for the write. */
  const play = async (id: string, chat: string, lists: string, write: string, a: CopyMoveAction, after = chat) => {
    const sent: LinkRequest[] = [];
    const link: NodeLink = { async request(r) {
      const sub = r.path.replace("/node/api/", "").replace(/\?.*/, "");
      if (r.method === "POST") { sent.push(r); return said(write); }
      if (r.path === "/node/info") return { status: 200, body: { id: "a".repeat(32), name: "Real", level: "admin" } };
      if (sub === "running") return { status: 200, body: { jobs: [], awaiting: [], status: {} } };
      return said(sub === "sessions" ? lists : sub === "projects" ? "the projects" : sent.length ? after : chat);
    } };
    const quiet = { review: async () => ({ ok: true, value: {} }) } as unknown as ChatManager;
    const m = createChatMover({ link, desktop: createDesktopClient(link, "a".repeat(32)), projects: createProjectsClient(link, "a".repeat(32)), manager: () => quiet, deviceId: async () => "f0".repeat(16), local: () => ({ sending: false, unsure: false, draft: false }) });
    const review = val(await m.review(id, a)), out = val(await m.confirm(review, YES));
    assert.deepEqual(sent.map((r) => [r.path, r.body]), [[said(write).path, said(write).sent]]);
    return { review, out };
  };
  const copied = await play(said("the chat").body.session.id, "the chat", "the lists", "copied", COPY, "the copy");
  assert.ok(copied.out.state === "copied" && !copied.out.cut && copied.out.chat.title === copied.review.title && copied.out.chat.folder === `${BASE}/shop`);
  const lost = said("the moved chat").body.session.id as string;
  const out = await play(lost, "the chat whose folder is gone", "the lists with a folder gone", "moved", { do: "move", to: "/kiln" }, "the moved chat");
  assert.ok(out.out.state === "moved" && out.out.asReviewed && out.out.chat.folder === `${BASE}/kiln`);

  assert.deepEqual(["copied at work", "moved at work", "moved to no project", "moved during a turn", "a copy of a teammate's", "a copy of a hosted run", "a teammate's moved", "a hosted run moved", "a copy on another agent", "a copy of no chat"].map((x) => said(x).status), [403, 403, 400, 409, 409, 409, 409, 409, 409, 404]);
  assert.equal(said("moved though its folder is there").status, 200, "the route doesn't ask, so the app does");
  assert.equal(said("relocated during a turn, to a worktree that is gone").body.cwd, `${BASE}/shop`, "why it isn't sent");
  assert.equal(said("a teammate's relocated").status, 200, "nor does it ask whose chat it is");
  // The mock has no field that the real answers lack, and its refusals have the same status.
  const d = demo(), ask = (path: string, body: unknown) => d.world.link.request({ nodeId: IDS.studio, method: "POST", path: `/node/api/sessions/${path}`, body });
  for (const [name, path, body] of [["copied", `${CHAT}/duplicate`, {}], ["moved", `${GONE_CHAT}/move`, { project: "/notes" }], ["moved to no project", `${CHAT}/move`, { project: "/nowhere" }], ["a copy of no chat", "nowhere/duplicate", {}]] as const) {
    const got = await ask(path, body), g = got.body as Record<string, any>, real = said(name);
    assert.equal(got.status, real.status, name);
    if (g.session) for (const k of Object.keys(g.session)) assert.ok(k in real.body.session || k === "mirror", `${name}: the real one has no "${k}"`);
  }
});

test("M02 a copy is one request, leaves the original alone, starts nothing, and says what it lacks", async () => {
  const d = demo(), before = JSON.stringify([d.there.chat(CHAT), d.desk.turnsOf(CHAT)]);
  const r = val(await d.studio.review(CHAT, COPY));
  assert.deepEqual([r.desktop, r.title, r.to.folder, r.to.project], ["Studio", copyTitle(d.there.chat(CHAT).title), `${BASE}/notes`, "/notes"]);
  assert.ok(["also what you add there after copying", "same folder", "tool you switched off by hand", "Git level"].every((w) => r.notes.join("\n").includes(w)));
  assert.equal(kind(await d.studio.confirm(r, undefined as never)), "invalid");
  assert.deepEqual(d.posts(), []);
  const [a, b] = await Promise.all([d.studio.confirm(r, YES), d.studio.confirm(r, YES)]), o = val(a);
  assert.equal(kind(b), "stale", "a second tap");
  assert.ok(o.state === "copied" && !o.cut && o.chat.chatId !== CHAT && o.chat.title === r.title);
  assert.deepEqual(d.posts(), [[`sessions/${CHAT}/duplicate`, {}]]);
  assert.equal(JSON.stringify([d.there.chat(CHAT), d.desk.turnsOf(CHAT)]), before);
  assert.ok(d.desk.turnsOf(o.chat.chatId).every((t) => t.status === "done"));
  // Another one is a new decision, and the first is pointed at.
  assert.match(val(await d.studio.review(CHAT, COPY)).notes[0]!, /already/);
  // The copy itself has no history of its own yet.
  assert.match(reasons(await d.studio.review(o.chat.chatId, COPY)), /remember none/);
});

test("M03 what can't be copied well isn't", async () => {
  const cases: [string, (d: Demo) => void, RegExp][] = [
    ["a turn", (d) => { d.desk.sendThere(CHAT, "Go on"); }, /running for good/],
    ["a card or a background command", (d) => { d.held.status.set(CHAT, { state: "background" }); }, /running for good/],
    ["another agent", (d) => { d.there.extra.set(CHAT, { agent: "codex" }); }, /Only a chat that runs on Claude/],
    ["an editor's", (d) => { d.there.chat(CHAT).origin = "vscode"; }, /editor or a terminal/],
    ["no word of a history", (d) => { d.there.extra.set(CHAT, { claude_session_id: undefined }); }, /doesn't say/],
    ["a teammate's", (d) => { d.there.chat(CHAT).origin = "team:sample"; }, /teammate/],
    ["another phone's", (d) => { d.there.chat(CHAT).origin = `node:${"c".repeat(32)}`; }, /Another of your devices/],
    ["a third machine's", (d) => { d.there.extra.set(CHAT, { mirror: { node: "x" } }); }, /on another machine/],
    ["a helper", (d) => { d.held.extra.set(CHAT, { parent_session: IDS.longChat }); }, /belongs to/],
    ["not in the list", (d) => { d.held.unlisted.add(CHAT); }, /doesn't list/],
    ["a list from before a restart", (d) => { d.held.staleList = true; }, /doesn't list/],
  ];
  for (const [name, make, want] of cases) {
    const d = demo();
    make(d);
    assert.match(reasons(await d.studio.review(CHAT, COPY)), want, name);
    assert.deepEqual(d.posts(), [], name);
  }
  const d = demo();
  d.held.status.set(CHAT, { state: "waiting" });
  assert.match(val(await d.studio.review(CHAT, COPY)).notes.join("\n"), /The copy doesn't\./, "a wait stays the original's");
});

test("M04 a move is for a chat whose folder is gone, shows both places, and the next message goes there", async () => {
  const d = demo();
  assert.match(reasons(await d.studio.review(CHAT, MOVE)), /This one's is there/);
  const s = await d.sessions.session(IDS.studio, GONE_CHAT);
  s.setDraft("Not sent yet");
  await d.trays.add(IDS.studio, GONE_CHAT, [{ name: "plan.txt", mime: "text/plain", size: 3, read: async () => "YWJj" }]);
  assert.equal((await d.pins.mayRun(IDS.studio, GONE_CHAT)).ok, true, "the pin knows it at its old place");
  const seen = val(await d.studio.look(GONE_CHAT));
  assert.ok(seen.missing && seen.noMove === null && seen.canChange);
  assert.deepEqual(val(await d.studio.targets(GONE_CHAT)).map((p) => p.project), ["/shop", "/notes", "/labs/weather"]);
  const r = val(await d.studio.review(GONE_CHAT, MOVE));
  assert.deepEqual([r.chat.folder, r.to.folder], [`${BASE}${GONE_PROJECT}`, `${BASE}/notes`]);
  assert.ok(["No file or folder is moved", "plain text", "can't undo", "looked up in the new project"].every((w) => r.notes.join("\n").includes(w)));
  const o = val(await d.studio.confirm(r, YES));
  assert.ok(o.state === "moved" && o.asReviewed && o.ready && !o.read && o.chat.chatId === GONE_CHAT);
  assert.deepEqual(d.posts(), [[`sessions/${GONE_CHAT}/move`, { project: "/notes" }]]);
  assert.equal(d.desk.turnsOf(GONE_CHAT)[0]!.prompt, `Look at ${BASE}/notes/shelves.txt`);
  assert.deepEqual(await d.pins.mayRun(IDS.studio, GONE_CHAT), { ok: true, folder: null, branch: null, basis: "fresh" });
  assert.equal(s.getSnapshot().draft.text, "Not sent yet");
  assert.equal(d.trays.of(IDS.studio, GONE_CHAT).get().files.length, 1);
  assert.match(reasons(await d.studio.review(GONE_CHAT, MOVE)), /is there/, "done is done");
  d.sessions.release(s);
});

test("M05 whatever would go on by itself holds a move, through #87", async () => {
  const cases: [string, (d: Demo) => void, RegExp][] = [
    ["a wait", (d) => { d.held.status.set(GONE_CHAT, { state: "waiting", on: CHAT }); }, /goal to reach/],
    ["a goal", (d) => { d.held.extra.set(GONE_CHAT, { goal: { state: "active" } }); }, /goal to reach/],
    ["the queue", (d) => { d.desk.pauseQueue(GONE_CHAT, true); d.desk.queueThere(GONE_CHAT, "Later"); }, /queue/],
    ["an automation", (d) => { d.held.automations = [{ id: "a", name: "Mornings", enabled: true, running: false, chat: "same", session_id: GONE_CHAT }]; }, /automation/],
    ["a helper still at work", (d) => { d.held.status.set(CHAT, { state: "working" }); d.held.extra.set(CHAT, { parent_session: GONE_CHAT }); d.held.unlisted.add(CHAT); }, /started from it/],
    ["a hidden wait", (d) => { d.held.event(GONE_CHAT, { type: "tool", name: "mcp__mystical__wait_for", summary: "" }, d.clock.now() / 1000 - 60); }, /for certain/],
    ["a Butler", (d) => { d.held.extra.set(GONE_CHAT, { butler: "{}" }); }, /Butler/],
  ];
  for (const [name, make, want] of cases) {
    const d = demo();
    make(d);
    const got = reasons(await d.studio.review(GONE_CHAT, MOVE));
    assert.match(got, want, name);
    assert.ok(!/archiv/i.test(got), `${name}: not #87's words`);
    assert.deepEqual(d.posts(), [], name);
  }
});

test("M06 what changed since the look stops it, and what changes at the very moment is told", async () => {
  let d = demo(), r = val(await d.studio.review(GONE_CHAT, MOVE));
  d.there.chat(GONE_CHAT).title = "Theirs";
  assert.equal(kind(await d.studio.confirm(r, YES)), "stale");
  r = val(await d.studio.review(GONE_CHAT, MOVE));
  d.desk.spec.projects.push(GONE_PROJECT);
  assert.match(reasons(await d.studio.confirm(r, YES)), /is there/, "the folder came back");
  d.desk.spec.projects.pop();
  assert.equal(kind(await d.studio.review(GONE_CHAT, { do: "move", to: "/nowhere" })), "stale");
  assert.deepEqual(d.posts(), []);
  r = val(await d.studio.review(GONE_CHAT, MOVE));
  d.there.beforeWrite = () => { d.desk.sendThere(GONE_CHAT, "One more thing"); };
  assert.equal(kind(await d.studio.confirm(r, YES)), "conflict", "the desktop itself refuses a running turn");
  assert.equal(d.there.chat(GONE_CHAT).project, GONE_PROJECT);
  d = demo(); r = val(await d.studio.review(CHAT, COPY));
  d.there.beforeWrite = () => { d.desk.sendThere(CHAT, "One more thing"); };
  const o = val(await d.studio.confirm(r, YES));
  assert.ok(o.state === "copied" && o.cut);
});

test("M07 a lost answer is looked up and never sent again", async () => {
  const write = (r: { path: string }) => /\/(duplicate|move)$/.test(r.path);
  let d = demo(), r = val(await d.studio.review(CHAT, COPY));
  d.world.lose("reply", write);
  let o = val(await d.studio.confirm(r, YES));
  assert.ok(o.state === "unsure" && o.seen?.title === r.title, "most likely the copy, and not said for certain");
  assert.equal(d.posts().length, 1);
  assert.equal(kind(await d.studio.confirm(r, YES)), "stale");
  d = demo(); d.world.lose("request", write);
  o = await once(d, CHAT, COPY);
  assert.ok(o.state === "unsure" && o.seen === null);
  assert.equal(d.posts().length, 1);
  d = demo(); d.world.lose("reply", write);
  o = await once(d, GONE_CHAT, MOVE);
  assert.ok(o.state === "moved" && o.read && o.ready);
  d = demo(); d.world.lose("request", write);
  o = await once(d, GONE_CHAT, MOVE);
  assert.ok(o.state === "unsure" && o.seen?.project === GONE_PROJECT);
  assert.equal(d.posts().length, 1);
});

test("M08 this phone's own sends, access, a wrong machine, offline, a removed phone", async () => {
  const d = demo();
  for (const c of [GONE_CHAT, CHAT]) await d.trays.add(IDS.studio, c, [{ name: "plan.txt", mime: "text/plain", size: 3, read: async () => "YWJj" }]);
  await d.trays.carry(IDS.studio, GONE_CHAT, "x", async () => null, () => "unsure");
  assert.match(reasons(await d.studio.review(GONE_CHAT, MOVE)), /whether it arrived/);
  await d.trays.carry(IDS.studio, CHAT, "x", async () => null, () => "unsure");
  assert.match(reasons(await d.studio.review(CHAT, COPY)), /whether it arrived/);

  const e = demo(), get = async () => val(await e.studio.review(CHAT, COPY));
  let r = await get();
  e.desk.setLevel("work");
  assert.equal(kind(await e.studio.confirm(r, YES)), "access");
  assert.equal(val(await e.studio.look(CHAT)).canChange, false);
  e.desk.setLevel("admin");
  r = await get();
  e.world.impostors.add(IDS.studio);
  assert.equal(kind(await e.studio.confirm(r, YES)), "wrong_machine");
  e.world.impostors.clear();
  r = await get();
  for (const way of ["lan", "tailscale", "cloudflare"] as const) e.world.down.add(way);
  assert.equal(kind(await e.studio.confirm(r, YES)), "unreachable");
  e.world.down.clear();
  r = await get();
  e.desk.removeDevice();
  assert.equal(kind(await e.studio.confirm(r, YES)), "refused");
  assert.deepEqual([...d.posts(), ...e.posts()], []);
});

test("M09 after the background, or an unpairing, an old yes counts for nothing", async () => {
  const d = demo(), r = val(await d.studio.review(CHAT, COPY));
  d.moves.suspend();
  assert.equal(kind(await d.studio.confirm(r, YES)), "stale");
  const mid = val(await d.studio.review(CHAT, COPY)), going = d.studio.confirm(mid, YES);
  d.moves.suspend();
  assert.equal(kind(await going), "stale");
  const old = d.studio.review(CHAT, COPY);
  d.moves.clear(IDS.studio);
  assert.equal(kind(await old), "stale");
  assert.equal(kind(await d.studio.look(CHAT)), "stale");
  assert.notEqual(d.moves.at(IDS.studio), d.studio);
  assert.deepEqual(d.posts(), []);
});

test("M10 nothing private is shown, stored or logged, and relocate is never sent", async (t) => {
  const logs = (["log", "warn", "error", "info", "debug"] as const).map((k) => t.mock.method(console, k, () => {}));
  const d = demo(), secret = "PRIVATE-WORDS", out: unknown[] = [];
  d.there.extra.set(CHAT, { chat_config: secret, disabled_tools: secret, handoff: secret, goal: secret });
  d.there.claude.set(CHAT, secret);
  for (const c of [CHAT, GONE_CHAT]) d.desk.turnsOf(c).forEach((x) => { x.prompt = secret; });
  d.held.status.set(CHAT, { state: "waiting", label: secret, then: secret });
  out.push(await d.studio.look(CHAT), await once(d, CHAT, COPY), await d.studio.look(GONE_CHAT), await once(d, GONE_CHAT, MOVE), [...d.kept]);
  assert.equal(JSON.stringify(out).includes(secret), false);
  assert.ok(logs.every((l) => l.mock.callCount() === 0));
  assert.ok(!d.world.traffic.some((r) => r.path.includes("relocate")));
  assert.equal(WORKTREE_MOVE.steps.length, 3);
});

test("M11 a teammate's chat stays read only at admin, also when it becomes one after the look", async () => {
  const both: [string, CopyMoveAction][] = [[CHAT, COPY], [GONE_CHAT, MOVE]];
  for (const origin of ["team:sample", "device-run:sample"]) {
    for (const [id, a] of both) {
      let d = demo();
      d.there.chat(id).origin = origin;
      const seen = val(await d.studio.look(id));
      assert.ok(seen.canChange && seen.readOnly && seen.noCopy && seen.noMove, `${origin}: nothing offered at admin`);
      assert.match(reasons(await d.studio.review(id, a)), /teammate|another machine, device or person/);
      // Only the list says so.
      d = demo(); d.there.extra.set(id, { origin }); d.there.chat(id).origin = "dashboard";
      assert.equal((await d.studio.review(id, a)).ok, false);
      // Between the look and the yes.
      d = demo(); let r = val(await d.studio.review(id, a));
      d.there.chat(id).origin = origin;
      assert.equal(kind(await d.studio.confirm(r, YES)), "held");
      assert.deepEqual(d.posts(), []);
      // After the last read: the desktop's own refusal.
      d = demo(); r = val(await d.studio.review(id, a));
      const before = d.there.chatsNow().length, at = d.there.chat(id).project;
      d.there.beforeWrite = () => { d.there.chat(id).origin = origin; };
      assert.equal(kind(await d.studio.confirm(r, YES)), "conflict");
      assert.deepEqual([d.there.chatsNow().length, d.there.chat(id).project, d.posts().length], [before, at, 1]);
    }
  }
});
