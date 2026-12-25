/* npm run check, in mobile/. The real client over contract/'s pretend desktops. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createDemoWorld, IDS, manualClock } from "../../../contract/mock/index.ts";
import { createMystical } from "../../../shared/node/index.ts";
import { createDesktops, type Confirm, type Question } from "./desktops";
import type { Keep } from "./keep";
import { modeOf } from "./modes";
import { chatsOf, laneIn, projectsOf } from "./rows";

const { studio, laptop, attic } = IDS;
function memory(): Keep {
  const kept = new Map<string, string>();
  return { load: async (k) => JSON.parse(kept.get(k) ?? "null"), save: async (k, v) => { kept.set(k, JSON.stringify(v)); } };
}
async function phone(keep = memory(), world = createDemoWorld({ paired: ["studio", "laptop", "attic"], latencyMs: 0, clock: manualClock() })) {
  const desktops = createDesktops(createMystical(world), keep);
  await desktops.refresh();
  const on = (id: string) => ({ machine: desktops.data().machines.find((m) => m.id === id), chats: desktops.data().chats.filter((c) => c.machine === id), projects: desktops.data().projects.filter((p) => p.machine === id) });
  const writes = () => world.traffic.filter((r) => r.method === "POST").map((r) => [r.nodeId, r.path.replace("/node/api/", "")]);
  return { world, desktops, keep, on, writes };
}
const yes: Confirm = async () => "send";
const ask = (machine: string, text = "Say hello", project = "/shop") => ({ machine, workspace: "default", project, worktree: false, text });

test("each desktop shows what it allows, and nothing of another", async () => {
  const { on } = await phone();
  assert.deepEqual(on(studio).chats.map((c) => c.title).sort(), ["Fix the wind arrow", "Split the basket rules", "Tidy the reading list"], "a copy of a third desktop's chat isn't Studio's");
  assert.ok(on(studio).chats.every((c) => c.lane === "idle"));
  assert.deepEqual(on(laptop).chats.map((c) => [c.title, c.lane]), [["Try the new checkout", undefined]], "at work, who is busy isn't known");
  assert.deepEqual([on(laptop).machine?.lists, on(attic).machine?.lists, on(attic).chats], ["all", "own", []]);
  assert.deepEqual(on(studio).projects.map((p) => p.name), ["Shop", "notes", "weather"]);
  assert.deepEqual(on(laptop).projects.map((p) => p.id), ["/shop"]);
});

test("a hidden project, an archived chat and a state from a newer desktop", () => {
  assert.deepEqual(projectsOf("m", { projects: ["/a", "/b"], names: {}, hidden: ["/b"], remotes: {} }).map((p) => p.id), ["/a"]);
  const c = (id: string, project: string, archived = 0) => ({ id, title: id, project, updated: 1, archived });
  assert.deepEqual(chatsOf("m", [c("1", "/a"), c("2", "/b"), c("3", "/a", 1)], ["/b"], [], () => undefined).map((x) => x.id), ["1"]);
  const running = { jobs: [], awaiting: [], status: { x: { state: "dreaming", kind: null, source: "", label: "" }, y: { state: "asking", kind: null, source: "", label: "" } } };
  assert.deepEqual([laneIn(running, "x"), laneIn(running, "y"), laneIn(running, "z")], [undefined, "ask", "idle"]);
});

test("silence keeps what was read, less access drops it, and only 'unpaired' erases", async () => {
  const { world, desktops, on } = await phone();
  world.down.add("tailscale");
  world.impostors.add(studio);
  await desktops.refresh();
  assert.deepEqual([on(laptop).machine?.state, on(laptop).chats.length], ["offline", 1]);
  assert.equal(on(studio).machine?.trouble, "Another machine answers at its address");
  assert.equal(on(studio).chats.length, 3);
  world.impostors.clear(); world.down.clear();
  world.desktop(studio).setLevel("run");
  world.desktop(laptop).removeDevice();
  await desktops.refresh();
  assert.deepEqual([on(studio).machine?.lists, on(studio).chats], ["own", []]);
  assert.deepEqual([on(laptop).machine?.state, on(laptop).chats, on(laptop).projects], ["removed", [], []]);
  assert.equal(on(attic).machine?.state, "online");
});

test("a start goes once, to the desktop that was picked", async () => {
  const { desktops, on, writes } = await phone();
  const ref = await desktops.start(ask(attic, "Say hello", "/backups"), yes);
  assert.deepEqual(writes(), [[attic, "sessions"], [attic, "run"]]);
  await desktops.refresh();
  assert.deepEqual(on(attic).chats.map((c) => [c.id, c.title]), [[ref.id, "Say hello"]], "a guest sees the chat it started");
  assert.equal(on(studio).chats.length, 3);
});

test("a message whose reply is lost is marked, survives a restart of the app, and is never sent again", async () => {
  const { world, desktops, keep, on, writes } = await phone();
  world.lose("reply", (r) => r.path === "/node/api/run");
  await assert.rejects(desktops.start(ask(studio), yes), /may have started on Studio\. Check there before/);
  const row = () => on(studio).chats.find((c) => c.title === "May not have been sent: Say hello");
  assert.ok(row(), "listed as unclear");
  assert.equal(row()!.lane, undefined);
  const again = await phone(keep, world), ref = { machine: studio, id: row()!.id };
  assert.equal(again.desktops.own(ref)?.unsure?.prompt, "Say hello");
  assert.equal(await again.desktops.settle(ref), "started");
  assert.equal(again.desktops.own(ref)?.unsure, undefined);
  assert.equal(writes().filter(([, path]) => path === "run").length, 1);
});

test("a message that never arrived stays unclear, and a lost new chat sends no message", async () => {
  const { world, desktops, on, writes } = await phone();
  world.lose("request", (r) => r.path === "/node/api/run");
  await assert.rejects(desktops.start(ask(studio), yes), /may have started on Studio/);
  const ref = on(studio).chats.find((c) => c.title.startsWith("May not"))!;
  assert.equal(await desktops.settle(ref), "not_seen");
  assert.ok(desktops.own(ref)?.unsure);
  world.lose("reply", (r) => r.path === "/node/api/sessions");
  await assert.rejects(desktops.start(ask(laptop), yes), /message wasn't sent.*check on Laptop/);
  assert.deepEqual(writes().filter(([id]) => id === laptop), [[laptop, "sessions"]]);
});

test("a start that surely failed is tried again in the chat it made", async () => {
  const { world, desktops, writes } = await phone();
  const send = world.link.request;
  let refuse = true;
  world.link.request = async (r) => (refuse && r.path === "/node/api/run" ? (refuse = false, { status: 409, body: { error: "busy" } }) : send(r));
  await assert.rejects(desktops.start(ask(studio), yes), /wasn't sent/);
  await desktops.start(ask(studio), yes);
  assert.deepEqual(writes().map(([, path]) => path), ["sessions", "run"]);
});

test("without a connection module there are no desktops, and nothing is made up", async () => {
  const d = createDesktops(null, memory());
  await d.refresh();
  assert.deepEqual(d.data(), { machines: [], projects: [], chats: [], butlers: [], loading: false });
  await assert.rejects(d.start(ask(studio), yes), /Nothing was sent/);
});

test("before the first message a person sees the desktop and its mode, and only 'send' sends", async () => {
  const { world, desktops, writes } = await phone();
  const plain = world.link.request, asked: Question[] = [];
  let mode: string | undefined;                                   // the mock has no modes; a desktop puts one in the chat it makes
  world.link.request = async (r) => {
    const got = await plain(r), b = got.body as { session?: object; sessions?: object[] };
    if (!r.path.startsWith("/node/api/sessions")) return got;
    const add = (s: object) => ({ ...s, ...(mode ? { permission_mode: mode } : {}) });
    return { ...got, body: b.session ? { session: add(b.session) } : { sessions: b.sessions!.map(add) } };
  };
  const answer = (...said: ("send" | "check" | "no")[]): Confirm => async (q) => { asked.push(q); return said.shift()!; };

  await assert.rejects(desktops.start(ask(studio), answer("no")), /^Error: Not sent\./);
  assert.deepEqual([asked[0]!.machine, asked[0]!.project, asked[0]!.mode.known], ["Studio", "Shop", false], "no mode said is 'not known', never a guess");
  assert.deepEqual(writes(), [[studio, "sessions"]], "nothing went out");

  mode = "bypassPermissions";                                     // set at the desktop meanwhile
  await desktops.start(ask(studio), answer("check", "send"));
  assert.match(asked[1]!.mode.line, /Bypass\. It runs commands and edits files there without asking you/, "read again for a second try");
  assert.deepEqual(writes(), [[studio, "sessions"], [studio, "run"]], "the same chat, one message, and no setting changed");

  await desktops.start(ask(attic, "Say hello", "/backups"), answer("send"));
  assert.equal(asked.at(-1)!.canCheck, false, "a guest can't read the chat again");
});

test("a mode is explained only when this app knows it", () => {
  assert.equal(modeOf({ agent: "claude", permission_mode: "default" }, "Studio").known, true);
  for (const c of [{ agent: "claude", permission_mode: "newer" }, { agent: "codex", permission_mode: "auto" }, { permission_mode: "plan" }, { agent: "claude", permission_mode: null }])
    assert.deepEqual([modeOf(c, "Studio").known, /may run commands without asking/.test(modeOf(c, "Studio").line)], [false, true]);
});
