/**
 * node --test contract/lessons/lessons.check.ts
 *
 * answers.json is the independent side: the real handlers of 89bc66d1 wrote it. The mock is played against it, and the
 * rest is behaviour against the mock. What matters most here is what is never asked.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createLessons, sayLessonsProblem, stepsThere, whyAway, whyThere, type LessonsProblem } from "../../shared/lessons/index.ts";
import type { LinkRequest, NodeLink } from "../../shared/node/index.ts";
import { DEMO_PAIRING, IDS, manualClock } from "../mock/index.ts";
import { createLessonsDemo } from "./mock.ts";

type Body = Record<string, any>;
interface Entry { name: string; level: "run" | "work" | "admin"; path: string; status: number; body: Body }
const LOG = (JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Entry[] }).answers;
const said = (name: string): Entry => { const e = LOG.find((x) => x.name === name); assert.ok(e, name); return e; };
const tick = () => new Promise((ok) => setTimeout(ok, 1));
const ONCE = ["/node/api/aifeatures", `/node/api/session/brief?session=${IDS.longChat}`, "/node/info"];

function demo() {
  const { world, lessons } = createLessonsDemo({ latencyMs: 0 }), book = createLessons(world.link), desk = book.open(IDS.studio, IDS.longChat);
  return { world, book, desk, studio: lessons.get(IDS.studio)!, asked: () => world.traffic.map((r) => r.path) };
}
/** The world's link, that keeps back the reply to the brief until `go`. */
function holding(link: NodeLink) {
  const held: (() => void)[] = [];
  return { held, link: { request: async (r: LinkRequest) => { const got = await link.request(r); if (r.path.includes("session/brief")) await new Promise<void>((ok) => held.push(ok)); return got; } } as NodeLink };
}

test("the mock answers what the real handlers answered", () => {
  const { world, lessons } = createLessonsDemo({ clock: manualClock() }), d = world.desktop(IDS.studio), m = lessons.get(IDS.studio)!, from = { deviceId: d.device!.id, route: "lan" as const };
  let played = 0;
  for (const e of LOG) {
    if (e.name.startsWith("brief of the")) continue;     // chats the mock hasn't got
    m.on = e.name === "switch on";
    d.setLevel(e.level);
    const got = d.handle(from, "GET", e.path, undefined), b = got.body as Body;
    if (b.features) b.features = b.features.map(({ key, enabled }: Body) => ({ key, enabled }));
    assert.deepEqual([e.name, got.status, b], [e.name, e.status, e.body]);
    played++;
  }
  assert.equal(played, LOG.length - 3);
});

test("one press asks three things, and nothing else ever leaves: no lesson, file, folder or project list", async () => {
  const sent: LinkRequest[] = [], { world } = demo();
  const book = createLessons({ request: (r: LinkRequest) => { sent.push(r); return world.link.request(r); } } as NodeLink), d = book.open(IDS.studio, IDS.longChat);
  for (let i = 0; i < 20; i++) await tick();
  assert.equal(sent.length, 0);
  await d.find();
  assert.deepEqual(sent.map((r) => r.path).sort(), ONCE);
  assert.deepEqual([d.get().place!.project, d.get().place!.desktop], ["/shop", "Studio"]);
  book.suspend(); d.putAway(); book.forget(IDS.studio); book.forget(null);
  for (let i = 0; i < 20; i++) await tick();
  assert.equal(sent.length, 3);
  await Promise.all([d.find(), d.find()]);       // two quick taps
  assert.equal(sent.length, 6);
  d.close(); await d.find();
  assert.equal(sent.length, 6);
  assert.ok(sent.every((r) => r.method === "GET" && r.nodeId === IDS.studio && ONCE.includes(r.path)));
});

test("what ships has no other request in it", () => {
  const paths: string[] = [];
  for (const dir of ["../../shared/lessons/", "../../mobile/src/lessons/"]) for (const f of readdirSync(new URL(dir, import.meta.url))) {
    const code = readFileSync(new URL(dir + f, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.ok(!/files\/|project=|mystical-dir|contract\//.test(code), f);
    paths.push(...[...code.matchAll(/["'`](\/node\/[a-z/]*)/g)].map((m) => m[1]!));
  }
  assert.deepEqual(paths.sort(), ["/node/api/aifeatures", "/node/api/session/brief", "/node/info"]);
});

test("lost access, another machine and the switch are each told apart from silence", async () => {
  const cases: [string, (x: ReturnType<typeof demo>) => void, LessonsProblem][] = [
    ["off", (x) => { x.studio.on = false; }, { kind: "off" }],
    ["old", (x) => { x.world.desktop(IDS.studio).lacks.add("aifeatures"); }, { kind: "old" }],
    ["work", (x) => { x.world.desktop(IDS.studio).setLevel("work"); }, { kind: "access" }],
    ["removed", (x) => { x.world.desktop(IDS.studio).removeDevice(); }, { kind: "refused", why: "unpaired" }],
    ["impostor", (x) => { x.world.impostors.add(IDS.studio); }, { kind: "wrong_machine" }],
    ["silent", (x) => { x.world.down.add("lan"); }, { kind: "unreachable" }],
  ];
  for (const [name, act, problem] of cases) {
    const x = demo(), beside = x.book.open(IDS.studio, IDS.longChat), other = x.book.open(IDS.laptop, IDS.laptopChat);
    x.world.desktop(IDS.laptop).setLevel("admin");
    await beside.find(); await other.find();
    act(x); await x.desk.find();
    assert.deepEqual([name, x.desk.get().problem, x.desk.get().place], [name, problem, null]);
    assert.deepEqual([name, beside.get().place !== null, other.get().place?.desktop], [name, name === "silent", "Laptop"]);
  }
  const SECRET = "Traceback /home/you/private";
  for (const reply of [{ status: 500, body: { error: SECRET } }, { status: 200, body: [] }, { status: 200, body: { features: SECRET } }]) {
    const { world } = demo(), d = createLessons({ request: async (r) => (r.path.endsWith("aifeatures") ? reply : world.link.request(r)) } as NodeLink).open(IDS.studio, IDS.longChat);
    await d.find();
    assert.deepEqual(d.get().problem, { kind: "desktop" });
    assert.ok(!JSON.stringify(d.get()).includes("Traceback") && !sayLessonsProblem(d.get().problem!, "Studio").includes("Traceback"));
  }
});

test("leaving, closing, unpairing and pairing anew drop what is there and what is still on its way", async () => {
  for (const way of ["suspend", "close", "forget", "putAway"] as const) {
    const { world } = demo(), h = holding(world.link), book = createLessons(h.link), d = book.open(IDS.studio, IDS.longChat);
    const old = d.find();
    while (!h.held.length) await tick();
    if (way === "suspend") book.suspend(); else if (way === "forget") {
      const studio = world.desktop(IDS.studio);
      studio.removeDevice(); book.forget(IDS.studio); world.pairNow(IDS.studio, DEMO_PAIRING.studio.grant); studio.setLevel("admin"); book.forget(IDS.studio);
    } else d[way]();
    const n = world.traffic.length;
    h.held[0]!(); await old;
    assert.deepEqual([way, d.get(), world.traffic.length], [way, { place: null, looking: false, problem: null }, n]);
    const again = d.find();
    if (way !== "close") { while (h.held.length < 2) await tick(); h.held[1]!(); }
    await again;
    assert.equal(d.get().place !== null, way !== "close", way);
  }
});

test("what the app knows of a desktop ends the visit, and silence doesn't", () => {
  const m = { name: "Studio", state: "online" };
  assert.deepEqual([whyAway(m, "admin"), whyAway({ ...m, state: "offline" }, "admin"), whyAway({ ...m, state: "connecting" }, "admin")], [null, null, null]);
  assert.match(whyAway({ ...m, state: "offline", trouble: "Another machine answers at its address" }, "admin")!, /^Another machine answers at its address, so/);
  for (const [x, level] of [[{ ...m, state: "removed" }, "admin"], [m, "work"], [m, null]] as const) assert.ok(whyAway(x, level));
});

test("the steps name the desktop, the project and what the Learn tab hasn't got", async () => {
  const { world, book, studio } = demo(), chats = world.desktop(IDS.studio)["chats"];
  const place = async (id: string) => { const d = book.open(IDS.studio, id); await d.find(); return d.get().place!; };
  assert.match(stepsThere(await place(IDS.longChat)).join(" "), /On Studio, open this chat and then its Learn tab\. It has the lessons of shop.*switched off for a project, the ones it has stay/);
  assert.match(whyThere("Studio"), /asks for no lesson, not even its name/);
  assert.equal((await place(IDS.mirrorChat)).why, "elsewhere");
  assert.equal((await place("nochat")).why, "unclear");
  assert.equal((await place("../x")).why, "unclear");
  chats.get(IDS.shortChat)!.chat.origin = "team:t1";
  assert.match(stepsThere(await place(IDS.shortChat)).join(" "), /teammate/);
  studio.worktrees.set(IDS.longChat, "wt-checkout");
  assert.match(stepsThere(await place(IDS.longChat)).join(" "), /worktree.*doesn't show them/);
  // The recorded briefs have the fields this goes by.
  const brief = (n: string) => said(`brief of the ${n} chat`).body.session as Body;
  assert.deepEqual([brief("main").project, brief("main").node, brief("worktree").worktree, brief("team").origin], ["/shop", "", "wt", "team:t1"]);
});
