/* npm run check, in mobile/. The real client and chat engine over contract/'s pretend desktops. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createDemoWorld, DEMO_PAIRING, IDS } from "../../../contract/mock/index.ts";
import { createMystical } from "../../../shared/node/index.ts";
import type { KeyValue } from "../../../shared/sessions/index.ts";
import { createDesktops, type Confirm, type Question } from "./desktops";
import { projectsOf } from "./rows";

const { studio, laptop, attic } = IDS;
function memory(): KeyValue & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: async (k) => data.get(k) ?? null, setItem: async (k, v) => { data.set(k, v); }, removeItem: async (k) => { data.delete(k); }, getAllKeys: async () => [...data.keys()] };
}
async function phone(storage = memory(), world = createDemoWorld({ paired: ["studio", "laptop", "attic"], latencyMs: 0 })) {
  const app = createMystical(world), desktops = createDesktops(app, storage, { everyMs: 5 });
  await desktops.refresh();
  const on = (id: string) => ({ machine: desktops.data().machines.find((m) => m.id === id), chats: desktops.data().chats.filter((c) => c.machine === id), projects: desktops.data().projects.filter((p) => p.machine === id) });
  const writes = (path: string) => world.traffic.filter((r) => r.method === "POST" && r.path === `/node/api/${path}`).map((r) => r.nodeId);
  return { app, world, desktops, storage, on, writes, end: () => desktops.sessions.suspend() };
}
const yes: Confirm = async () => "send";
const ask = (machine: string, text = "Say hello", project = "/shop") => ({ machine, workspace: "default", project, worktree: false, text });

test("each desktop shows what it allows, and nothing of another", async () => {
  const { on } = await phone();
  assert.deepEqual(on(studio).chats.map((c) => c.title).sort(), ["Fix the wind arrow", "Listed from another machine", "Split the basket rules", "Tidy the reading list"]);
  assert.ok(on(studio).chats.every((c) => c.lane === "idle"));
  assert.deepEqual(on(laptop).chats.map((c) => [c.title, c.lane]), [["Try the new checkout", undefined]], "at work, who is busy isn't known");
  assert.deepEqual([on(laptop).machine?.lists, on(attic).machine?.lists, on(attic).chats], ["all", "own", []]);
  assert.deepEqual(on(studio).projects.map((p) => p.name), ["Shop", "notes", "weather"]);
  assert.deepEqual(projectsOf("m", { projects: ["/a", "/b"], names: {}, hidden: ["/b"], remotes: {} }).map((p) => p.id), ["/a"]);
});

test("silence keeps what was read, less access drops it, and only 'unpaired' empties a list", async () => {
  const { world, desktops, on } = await phone();
  world.down.add("tailscale");
  world.impostors.add(studio);
  await desktops.refresh();
  assert.deepEqual([on(laptop).machine?.state, on(laptop).chats.length], ["offline", 1]);
  assert.equal(on(studio).machine?.trouble, "Another machine answers at its address");
  assert.equal(on(studio).chats.length, 4);
  world.impostors.clear(); world.down.clear();
  world.desktop(studio).setLevel("run");
  world.desktop(laptop).removeDevice();
  await desktops.refresh();
  assert.deepEqual([on(studio).machine?.lists, on(studio).chats], ["own", []]);
  assert.deepEqual([on(laptop).machine?.state, on(laptop).chats, on(laptop).projects], ["removed", [], []]);
  assert.equal(on(attic).machine?.state, "online");
});

test("one chat and one message, for the desktop that was picked, after a yes to its real mode", async () => {
  const { desktops, on, writes, end } = await phone(), asked: Question[] = [];
  const answer = (...said: ("send" | "check" | "no")[]): Confirm => async (q) => { asked.push(q); return said.shift()!; };
  await desktops.start(ask(laptop), answer("check", "send"));
  assert.deepEqual(asked.map((q) => [q.machine, q.project, q.mode.label]), [["Laptop", "shop", "Ask first"], ["Laptop", "shop", "Ask first"]], "the profile's mode, asked for again");
  assert.deepEqual([writes("sessions"), writes("run")], [[laptop], [laptop]]);

  const kept = await desktops.start(ask(attic, "Back it up", "/backups"), answer("no"));
  assert.equal(asked.at(-1)!.mode.tone, "careless");
  assert.deepEqual([writes("sessions"), writes("run")], [[laptop, attic], [laptop]], "a no sends nothing");
  const s = await desktops.sessions.session(kept.machine, kept.id);
  assert.equal(s.getSnapshot().draft.text, "Back it up", "and the chat keeps the message");
  await desktops.refresh();
  assert.deepEqual(on(attic).chats.map((c) => c.id), [kept.id], "a guest sees the chat it started");
  await assert.rejects(desktops.start({ ...ask(studio), worktree: true }, yes), /can't make a worktree/);
  assert.equal(writes("sessions").length, 2);
  await end();
});

test("a mode that changes while the question is up is another question", async () => {
  const { app, desktops, writes, end } = await phone(), seen: string[] = [];
  await desktops.start(ask(laptop), async (q) => {
    seen.push(q.mode.label);
    if (seen.length > 1) return "no";
    const list = await app.desktop(laptop).chats();
    const made = list.ok ? list.value.sessions.find((c) => !c.asked && c.origin?.startsWith("node:"))! : assert.fail();
    await app.desktop(laptop).controls.choose(made.id, { permissionMode: "bypassPermissions", confirmed: true });
    return "send";
  });
  assert.deepEqual([seen, writes("run")], [["Ask first", "Bypass"], []]);
  await end();
});

test("a message whose reply is lost is listed as unclear, also after a restart of the app, and never sent again", async () => {
  const one = await phone();
  one.world.lose("request", (r) => r.path === "/node/api/run");
  const ref = await one.desktops.start(ask(studio), yes);
  await one.desktops.refresh();
  const row = (p: typeof one) => p.on(studio).chats.find((c) => c.id === ref.id)!;
  assert.match(row(one).title, /^May not have been sent: /);
  assert.equal(row(one).lane, undefined);
  await one.end();
  const two = await phone(one.storage, one.world);
  assert.match(row(two).title, /^May not have been sent: /);
  assert.equal(one.writes("run").length, 1);
  one.world.lose("reply", (r) => r.path === "/node/api/sessions");
  await assert.rejects(two.desktops.start(ask(laptop), yes), /Laptop may have made an empty chat, but your message wasn't sent/);
  assert.equal(one.writes("run").length, 1);
});

test("paired anew or forgotten: nothing from before comes back, also not from an answer on its way", async () => {
  const { app, world, desktops, storage, on, end } = await phone();
  const kept = await desktops.start(ask(attic, "A private draft", "/backups"), async () => "no");
  await (await desktops.sessions.session(kept.machine, kept.id)).suspend();
  assert.match(JSON.stringify([...storage.data]), /A private draft/);

  // An old read hangs while the phone pairs with the same desktop again.
  const plain = world.link.request.bind(world.link);
  let let_go = () => {};
  const hold = new Promise<void>((go) => { let_go = go; });
  world.link.request = async (r) => { const got = await plain(r); if (r.nodeId === attic) await hold; return got; };
  const old = desktops.refresh();
  await new Promise((r) => setTimeout(r, 20));
  world.link.request = plain;
  const { address, code } = DEMO_PAIRING.attic;
  assert.ok((await app.pair({ address: { transport: "cloudflare", address }, code })).ok);
  const cleared = desktops.clear(attic);
  assert.equal(on(attic).machine, undefined, "gone at once");
  await cleared;
  await desktops.refresh();
  let_go();
  await old;
  assert.doesNotMatch(JSON.stringify([...storage.data]), /A private draft/);
  assert.deepEqual([on(attic).machine?.state, on(attic).chats], ["online", []]);
  assert.equal(on(studio).chats.length, 4, "another desktop keeps its own");

  await app.forget(studio);
  await desktops.clear(studio);
  await desktops.refresh();
  assert.equal(on(studio).machine, undefined);
  await desktops.clear(null);
  assert.deepEqual([...storage.data.keys()].filter((k) => k.startsWith("mystical.sessions")), []);
  await end();
});
