/* npm run check, in mobile/. The real client and chat engine over contract/'s pretend desktops. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addSendTargets, placeOn } from "../../../contract/projects/sendMock.ts";
import { DEMO_PAIRING, IDS } from "../../../contract/mock/index.ts";
import { createProjectsDemo, repoOf } from "../../../contract/projects/mock.ts";
import { addRivendellJobs, demoRivendellJobs, JOBS } from "../../../contract/rivendellJobs/mock.ts";
import { createMystical } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import type { KeyValue } from "../../../shared/sessions/index.ts";
import { buildList, DEFAULT_PREFS } from "../sidebar/model";
import { createDesktops, type Confirm, type Question } from "./desktops";

const { studio, laptop, attic } = IDS;
function memory(): KeyValue & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: async (k) => data.get(k) ?? null, setItem: async (k, v) => { data.set(k, v); }, removeItem: async (k) => { data.delete(k); }, getAllKeys: async () => [...data.keys()] };
}
async function phone(storage = memory(), demo = createProjectsDemo({ paired: ["studio", "laptop", "attic"], latencyMs: 0 })) {
  addSendTargets(demo.world);
  const { world, projects } = demo, pins = pinWorktrees(world.link, storage), app = createMystical({ link: pins.link, pairing: world.pairing }), desktops = createDesktops(app, storage, { link: pins.link, everyMs: 5 });
  await desktops.refresh();
  const on = (id: string) => ({ machine: desktops.data().machines.find((m) => m.id === id), chats: desktops.data().chats.filter((c) => c.machine === id), projects: desktops.data().projects.filter((p) => p.machine === id) });
  const writes = (path: string) => world.traffic.filter((r) => r.method === "POST" && r.path === `/node/api/${path}`).map((r) => r.nodeId);
  return { demo, pins, trees: projects, app, world, desktops, storage, on, writes, end: () => desktops.sessions.suspend() };
}
const yes: Confirm = async () => "send";
const ask = (machine: string, text = "Say hello", project = "/shop") => ({ machine, workspace: "default", project, worktree: false, text });

test("each desktop shows what it allows, and nothing of another", async () => {
  const { on } = await phone();
  assert.deepEqual(on(studio).chats.map((c) => c.title).sort(), ["Fix the wind arrow", "Listed from another machine", "Split the basket rules", "Tidy the reading list"]);
  assert.ok(on(studio).chats.every((c) => c.lane === (c.title === "Listed from another machine" ? undefined : "idle")), "what a copy does on its own machine isn't told here");
  assert.deepEqual(on(laptop).chats.map((c) => [c.title, c.lane]), [["Try the new checkout", undefined]], "at work, who is busy isn't known");
  assert.deepEqual([on(laptop).machine?.lists, on(attic).machine?.lists, on(attic).chats], ["all", "own", []]);
  assert.deepEqual(on(studio).projects.map((p) => p.name), ["Shop", "notes", "weather"]);
  assert.deepEqual([on(studio).machine?.workspace, on(studio).projects.map((p) => p.workspace), on(studio).chats.find((c) => c.project === "/shop")?.workspace], ["w-client00", ["w-client00", "default", "default"], "w-client00"]);
  assert.deepEqual([on(laptop).machine?.canWorktree, on(laptop).machine?.workspaces, on(attic).machine?.canWorktree], [true, [], false]);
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
  await assert.rejects(desktops.start({ ...ask(attic, "x", "/backups"), worktree: true }, yes));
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
  const two = await phone(one.storage, one.demo);
  assert.match(row(two).title, /^May not have been sent: /);
  assert.equal(one.writes("run").length, 1);
  one.world.lose("reply", (r) => r.path === "/node/api/sessions");
  await assert.rejects(two.desktops.start(ask(laptop), yes), /may or may not have been done.* Your message wasn't sent/);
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

test("a new chat works in exactly the checkout that was picked, or isn't made", async () => {
  const { desktops, trees, writes, world, end } = await phone(), shop = trees.get(studio)!, asked: Question[] = [], say: Confirm = async (q) => { asked.push(q); return "send"; };
  const list = await desktops.projects(studio).checkouts("/shop");
  assert.ok(list.ok);
  const tree = list.value.checkouts.find((c) => c.branch === "wt/checkout")!;
  desktops.places.pick(tree);
  await assert.rejects(desktops.start(ask(studio), say), /also "Main checkout"/);
  const a = await desktops.start({ ...ask(studio), worktree: true }, say);
  assert.deepEqual([asked.at(-1)!.worktree, shop.ranIn.at(-1)], ["wt/checkout", { chatId: a.id, folder: tree.path }]);
  await desktops.start({ ...ask(studio, "Round the totals"), worktree: true }, say);
  assert.match(asked.at(-1)!.worktree!, /^wt\/round-the-totals/);
  await desktops.start(ask(studio), say);
  assert.equal(asked.at(-1)!.worktree, null);
  // Gone between the pick and Start: no other folder, no chat, no message.
  const had = [writes("sessions").length, writes("run").length];
  desktops.places.pick(tree);
  const repo = shop.repos.get("/shop")!;
  repo.trees = repo.trees.filter((t) => t.branch !== "wt/checkout");
  await assert.rejects(desktops.start({ ...ask(studio), worktree: true }, say), /isn't there any more/);
  assert.deepEqual([writes("sessions").length, writes("run").length], had);
  // And its chat there gets nothing either, while Stop would still go.
  const s = await desktops.sessions.session(studio, a.id);
  s.setDraft("Go on");
  assert.equal(await s.send({ place: placeOn(s) }), false);
  assert.deepEqual([writes("run").length, writes("send").length, s.getSnapshot().draft.text], [had[1], 0, "Go on"]);
  assert.equal(world.traffic.some((r) => r.path.includes("worktree/remove")), false);
  await end();
});

test("General chat, which has no repository, starts in its own folder, answers and opens again; a repository of that name still gets its worktree", async () => {
  const demo = createProjectsDemo({ paired: ["studio", "attic"], latencyMs: 0 }), talk = "/.mystical-chats/general-chat", folder = `/home/you/work${talk}`;
  for (const id of [studio, attic]) {
    const there = demo.projects.get(id)!;
    there.desktop.spec.projects.push(talk, "/general-chat"); there.desktop.spec.names = { ...there.desktop.spec.names, [talk]: "Allgemeines" };
    there.repos.set("/general-chat", repoOf("/general-chat"));      // and none for `talk`
  }
  const { desktops, on, trees, writes, world, storage, end } = await phone(memory(), demo), asked: Question[] = [], say: Confirm = async (q) => { asked.push(q); return "send"; };
  assert.deepEqual(on(studio).projects.filter((p) => p.id.endsWith("/general-chat")).map((p) => [p.name, p.talk]), [["Allgemeines", true], ["general-chat", undefined]], "by where it is, not by its name");
  // What the sheet sent before it knew: "New worktree", every project's default.
  const at = await desktops.start({ ...ask(studio, "Say hello", talk), worktree: true }, say);
  assert.deepEqual([asked[0]!.project, asked[0]!.worktree, asked[0]!.talk], ["Allgemeines", null, true]);
  assert.deepEqual([writes("sessions"), writes("run"), writes("git/worktree")], [[studio], [studio], []]);
  assert.deepEqual(trees.get(studio)!.ranIn.at(-1), { chatId: at.id, folder });
  const s = await desktops.sessions.session(studio, at.id);
  const over = async (x: typeof s) => { for (let n = 0; n < 200 && !(x.getSnapshot().link === "online" && x.getSnapshot().turn.state === "ended"); n++) await new Promise((r) => setTimeout(r, 10)); };
  await over(s);
  assert.deepEqual([s.getSnapshot().turn.state, s.getSnapshot().rows.length > 1], ["ended", true], "the first reply is there");
  // Opened again by a new run of the app, it goes on in the same folder.
  await end();
  const two = await phone(storage, demo), again = await two.desktops.sessions.session(studio, at.id);
  assert.equal(two.on(studio).chats.find((c) => c.id === at.id)?.project, talk);
  await over(again);
  assert.ok(again.getSnapshot().rows.length > 1, "with what was said");
  again.setDraft("Go on");
  for (let n = 0; n < 200 && !placeOn(again); n++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(await again.send({ place: placeOn(again) }), true);
  assert.deepEqual([trees.get(studio)!.ranIn.at(-1)!.folder, writes("run").length, writes("send").length], [folder, 1, 1]);
  // At "run" too, where no worktree could be asked for.
  await two.desktops.start(ask(attic, "Say hello", talk), say);
  assert.equal(trees.get(attic)!.ranIn.at(-1)!.folder, folder);
  // The repository beside it is a repository.
  await two.desktops.start({ ...ask(studio, "Round it", "/general-chat"), worktree: true }, say);
  assert.deepEqual([asked.at(-1)!.worktree, asked.at(-1)!.talk, writes("git/worktree")], ["wt/round-it", undefined, [studio]]);
  // Its reply lost: said as unclear, and not made or sent a second time.
  const had = [writes("sessions").length, writes("run").length];
  world.lose("reply", (r) => r.path === "/node/api/sessions");
  await assert.rejects(two.desktops.start({ ...ask(studio, "Once", talk), worktree: true }, say), /may or may not have been done.* Your message wasn't sent/);
  assert.deepEqual([writes("sessions").length, writes("run").length], [had[0]! + 1, had[1]]);
  // Gone there, or never there: that desktop says so, and nothing is made or sent in its place.
  const { projects } = demo.projects.get(studio)!.desktop.spec;
  projects.splice(projects.indexOf(talk), 1);
  await assert.rejects(two.desktops.start(ask(studio, "x", talk), say));
  await assert.rejects(two.desktops.start(ask(studio, "x", "/.mystical-chats/nowhere"), say));
  assert.equal(writes("run").length, had[1]);
  await two.end();
});

test("a desktop where a change isn't over yet gets no new chat, and two of one name are told apart without a route", async () => {
  const demo = createProjectsDemo({ paired: ["studio", "attic"], latencyMs: 0 }), { world } = demo, app = createMystical(world);
  world.desktop(attic).spec.name = "Studio";
  const d = createDesktops(app, memory(), { link: world.link, everyMs: 5, guard: { blocked: () => "Wait.", born: () => {} } });
  await d.refresh();
  await assert.rejects(d.start(ask(studio), yes), /Nothing was started. Wait/);
  assert.equal(world.traffic.filter((r) => r.path.endsWith("/run")).length, 0);
  const names = d.data().machines.map((m) => m.name);
  assert.deepEqual([names[0], /^Studio \(id [0-9a-f]{6}\)$/.test(names[1]!)], ["Studio (192.168.1.20)", true]);
  await d.sessions.suspend();
});

test("a job's chat is grouped by the desktop's own rule, copies too, and is never named by its prompt", async () => {
  const demo = createProjectsDemo({ paired: ["studio", "laptop"], latencyMs: 0 }), all = demoRivendellJobs(); addRivendellJobs(demo.world, all);
  const rows = demo.world.desktop(studio)["chats"], as = (id: string, o: object) => rows.set(id, { chat: { ...rows.get(IDS.shortChat)!.chat, id, title: "A client's private words", device: null, team: null, job: null, ...o } as never, turns: [], events: [] });
  const far = "9".repeat(32), copy = (id: string, origin: string | null) => as(id, { origin: `mirror:${far}`, mirror: { node: far, origin, project: "/x" } });
  as("dup", { origin: "rivendell:team" }); as("old", { origin: "terminal", job: { kind: "review" } }); as("folder", { origin: "terminal", project: "/.bridge_uploads/video-c4be1518" });
  as("lookalike", { origin: "rivendellx" }); as("plain", { origin: "dashboard", job: { untrusted: true } }); as("sent", { origin: "team:t1", team: { from: "x" }, job: { kind: "review" } });
  copy("copied", "rivendell:team"); copy("copiedplain", "dashboard"); copy("copiedteam", "team:t1");
  const p = await phone(memory(), demo), on = (id: string) => p.on(studio).chats.find((c) => c.id === id)!;
  assert.deepEqual(["dup", "old", "folder", "copied", JOBS.question].map((id) => [on(id).plugin, on(id).title]), [["Rivendell jobs", "Rivendell job"], ["Rivendell jobs", "Review"], ["Rivendell jobs", "Rivendell job"], ["Rivendell jobs", "Rivendell job"], ["Rivendell jobs", "Free delivery bar in the basket"]]);
  assert.deepEqual([on(JOBS.outside).title, on(JOBS.question).lane], ["Client health", "ask"], "Rivendell sent no name, and the desktop made one from the prompt");
  assert.deepEqual(["lookalike", "plain", "sent", "copiedplain", "copiedteam", IDS.shortChat].map((id) => on(id).plugin), Array(6).fill(undefined));
  assert.doesNotMatch(JSON.stringify(p.on(studio).chats.filter((c) => c.plugin)), /private|example\.com|token|untrusted|request/);
  assert.deepEqual(p.on(laptop).chats.filter((c) => c.plugin).map((c) => [c.id, c.machine, c.lane]), [[JOBS.laptop, laptop, undefined]], "at work the group is known, and who waits isn't");
  const asked = demo.world.traffic.length; demo.world.desktop(studio).setLevel("run"); await p.desktops.refresh();
  assert.deepEqual([p.on(studio).chats, demo.world.traffic.slice(asked).some((r) => r.nodeId === studio && /sessions|running|rivendell/.test(r.path))], [[], false]);
  await p.end();
});

test("a job's name that holds a link with no scheme gives way to its kind, and an ordinary name stays", async () => {
  const demo = createProjectsDemo({ paired: ["studio"], latencyMs: 0 }), secret = /sample|fake|192\.168|localhost/i;
  const links = ["sample.example/path?item=fake", "Fix sample.example/path now", "Look (sample.example:8080/fake)", "sample.example?fake", "sample.example#fake", "Sample.Example./fake", "sample.example\\fake", "sample/path?item=fake",
    "localhost:3000/fake", "192.168.0.9:8080", "git@sample.example:fake/app.git", "sample.example%2Ffake", "sam\u200bple.exa\u200bmple/fake", "ｓａｍｐｌｅ．ｅｘａｍｐｌｅ／ｆａｋｅ", `${"Long ".repeat(27)}sample.example/fake`];
  const names = ["Fix the login redirect", "Bump next.js#12 and/or v1.2/v1.3", "Crash at src/app.ts:42", "What does README.md say?", "Q3/Q4 report: 50% done", "Réglages: écran d'accueil", "Use a=b & c", "@types/node 22.1"];
  const all = [...links, ...names], ids = all.map((_, i) => `${"0".repeat(8 - String(i).length)}${i}-0000-4000-8000-000000000000`);
  addRivendellJobs(demo.world, { [studio]: { chats: all.map((title, i) => ({ id: ids[i]!, on: "11111111", title, ago: 60 + i, job: { kind: "review", request: `r${i}`, outcome: "completed" } })) } });
  const p = await phone(memory(), demo), prefs = { ...DEFAULT_PREFS, tab: "plugins" as const };
  const rows = buildList({ data: p.desktops.data(), prefs, scope: { machine: null, workspace: null }, find: "" }).flatMap((i) => (i.t === "chat" ? [i] : []));
  const shown = new Map(rows.map((r) => [r.chat.id, r.chat.title]));
  assert.deepEqual(ids.map((id) => shown.get(id)), [...links.map(() => "Review"), ...names]);
  assert.doesNotMatch(JSON.stringify(rows), secret, "nothing a row keeps, shows or reads out has it");
  await p.end();
});

test("a tap on a job's row opens that very chat of that desktop, and its row says no address and none of the prompt", async () => {
  const demo = createProjectsDemo({ paired: ["studio", "laptop"], latencyMs: 0 }), id = JOBS.sent, says = "INVENTED PROMPT WORDS";
  const spec = (title: string, prompt?: string) => ({ chats: [{ id, on: "11111111", title, prompt, ago: 60, job: { kind: "review", request: "r1", outcome: "completed" } }] });
  addRivendellJobs(demo.world, { [studio]: spec("Fix https://sample.example/a?token=invented and www.sample.example/b now"), [laptop]: spec("x", `${says} https://sample.example/c`) });
  const p = await phone(memory(), demo), d = p.desktops.data(), { sessions } = p.desktops, prefs = { ...DEFAULT_PREFS, tab: "plugins" as const };
  const rows = buildList({ data: d, prefs, scope: { machine: null, workspace: null }, find: "" }).flatMap((i) => (i.t === "chat" ? [i] : []));
  assert.deepEqual(rows.map((r) => [r.chat.machine, r.chat.id, r.chat.title]), [[studio, id, "Fix [link] and [link] now"], [laptop, id, "Review"]]);
  assert.doesNotMatch(JSON.stringify(rows), /sample\.example|invented|INVENTED/, "all that a row, and what it reads out, is made of");
  const settle = () => new Promise((r) => setTimeout(r, 40)), tap = async (r: (typeof rows)[number]) => { const s = await sessions.session(r.chat.machine, r.chat.id); await settle(); return s; };
  const [one, two] = [await tap(rows[0]!), await tap(rows[1]!)];
  assert.deepEqual([one, two].map((s) => [s.nodeId, s.getSnapshot().chat?.id, s.getSnapshot().access]), [[studio, id, "drive"], [laptop, id, "read"]]);
  assert.equal(demo.world.traffic.some((r) => r.path.includes("rivendell")), false, "the chat itself: no job is looked up");
  sessions.release(one); sessions.release(two);
  // The same rows, tapped after what this phone may do there changed.
  demo.world.desktop(studio).setLevel("work"); demo.world.desktop(laptop).setLevel("run");
  const [low, shut] = [await tap(rows[0]!), await tap(rows[1]!)]; low.setDraft("Go on"); assert.equal(await low.send({ place: placeOn(low) }), false);
  assert.deepEqual([low, shut].map((s) => [s.getSnapshot().access, s.getSnapshot().turn.state, s.getSnapshot().rows.length > 0]), [["read", "ended", true], ["none", "none", false]]);
  sessions.release(low); demo.world.desktop(studio).removeDevice();
  const out = await tap(rows[0]!); assert.deepEqual([out.getSnapshot().link, out.getSnapshot().rows.length, [...p.writes("run"), ...p.writes("send")]], ["offline", 0, []]);
  await p.end();
});
