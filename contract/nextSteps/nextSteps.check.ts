/* node --import ./shared/themes/extless.mjs --test contract/nextSteps/nextSteps.check.ts
   Next steps over the invented desktops and the app's own projects client. Needs #62's app beside it. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createNextSteps, plain, sayAge, say, sayStepsProblem, type StepsResult } from "../../shared/nextSteps/index.ts";
import { createProjectsClient } from "../../shared/projects/index.ts";
import { withholdReceived, type Level, type LinkRequest, type NodeLink } from "../../shared/node/index.ts";
import { quietLink, ruleless } from "../../mobile/src/data/quiet.ts";
import { blocked } from "../../mobile/src/nextSteps/newChat.ts";
import { IDS } from "../mock/index.ts";
import { createProjectsDemo } from "../projects/mock.ts";
import { addNextSteps, rawStep, type RawStep } from "./mock.ts";

const S = IDS.studio, L = IDS.laptop, T0 = Date.UTC(2026, 11, 25, 9);
function setup() {
  const { world, projects } = createProjectsDemo({ latencyMs: 0 }), next = addNextSteps(world, T0 / 1000);
  const asks: LinkRequest[] = [], inner = ruleless(withholdReceived(quietLink(world.link)));
  const link: NodeLink = { request(r) { asks.push(r); return inner.request(r); } };
  const at = (id: string) => createNextSteps(link, createProjectsClient(link, id));
  const posts = () => asks.filter((r) => r.method === "POST");
  return { world, trees: projects.get(S)!, studio: next.get(S)!, laptop: next.get(L)!, c: at(S), at, asks, posts };
}
function got<T>(r: StepsResult<T>): T { assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.problem)); return r.value; }
function kind(r: StepsResult<unknown>): string { assert.ok(!r.ok, "it went through"); return r.problem.kind; }

test("the mock answers as the real handlers do", async () => {
  const kept = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: { name: string; level: Level; method: "GET" | "POST"; path: string; sent?: unknown; status: number; body: Record<string, unknown> & { items?: RawStep[]; error?: string } }[] };
  const { world, studio } = setup();
  let seen = 0;
  for (const a of kept.answers) {
    world.desktop(S).setLevel(a.level);
    const project = /notes/.test(a.path) ? "/notes" : "/shop", slot = a.body.items;
    studio.slots.clear(); studio.looking.clear();
    studio.on = a.body.enabled !== false;
    if (slot && a.body.generated) studio.finish(project, slot, a.body.generated as number);
    if (a.body.refreshing) studio.looking.add(project);
    studio.dud = true;       // the recorder's thread hadn't begun when it answered
    const r = await world.link.request({ nodeId: S, method: a.method, path: `/node/api/${a.path}`, ...(a.sent ? { body: a.sent } : {}) });
    assert.deepEqual({ status: r.status, body: r.body }, { status: a.status, body: a.body }, a.name);
    for (const x of slot ?? []) { assert.deepEqual(Object.keys(rawStep("/shop", 0, "a", "b", "c")).sort(), Object.keys(x).filter((k) => k !== "_rank").sort()); assert.equal(rawStep("/shop", 0, x.title, x.why, x.evidence).prompt, x.prompt); seen++; }
  }
  assert.ok(seen > 3);
});

test("only the one project is asked for, reading writes nothing, and other folders' items stay out", async () => {
  const { c, at, asks, posts } = setup();
  const b = got(await c.board("/shop"));
  assert.deepEqual([b.name, b.steps.length, b.left, b.on, b.refreshing], ["Shop", 3, 0, true, false]);
  const notes = got(await c.board("/notes"));
  assert.deepEqual([notes.steps.length, notes.left], [2, 1]);
  assert.ok(!JSON.stringify(notes).includes("another folder"));
  const n = asks.length;
  for (const bad of ["", "shop"]) assert.equal(kind(await c.board(bad)), "invalid");
  assert.equal(asks.length, n);
  assert.equal(kind(await c.board("/elsewhere")), "not_found");
  assert.ok(asks.filter((r) => /\/next/.test(r.path)).every((r) => /\?project=%2F\w+&kind=next$/.test(r.path)));
  assert.equal(posts().length, 0);
  // Laptop's project has the same key and its suggestion the same id. At "work" it tells nothing.
  assert.equal(kind(await at(L).board("/shop")), "access");
  assert.equal(kind(await at(L).reviewStart(b, b.steps[0]!)), "invalid");
});

test("a suggestion ends as its exact words and the main checkout, and nothing is sent", async () => {
  const { c, posts } = setup(), b = got(await c.board("/shop")), r = got(await c.reviewStart(b, b.steps[2]!));
  assert.equal(r.words, "<b>Invented issue</b> [open me](https://example.com/invented)\n\nWhy this is next: open issue, never labelled\nWhere to look: #12\n\nStart by confirming this is still worth doing, then do it.");
  assert.deepEqual([r.checkout.main, r.checkout.path, r.checkout.nodeId], [true, "/home/you/work/shop", S]);
  assert.deepEqual(got(await c.confirmStart(r)), r);
  assert.equal(posts().length, 0);
});

test("at the yes everything is looked at again", async () => {
  const { c, world, studio, trees, posts } = setup(), b = got(await c.board("/shop")), r = got(await c.reviewStart(b, b.steps[1]!));
  // The same id is another suggestion after another look.
  studio.finish("/shop", [rawStep("/shop", 0, "One", "", ""), rawStep("/shop", 1, "Another one", "", "")], 5);
  assert.equal(kind(await c.confirmStart(r)), "stale");
  const b2 = got(await c.board("/shop")), r2 = got(await c.reviewStart(b2, b2.steps[1]!));
  trees.repos.get("/shop")!.trees[0]!.branch = "feat/x";
  assert.equal(kind(await c.confirmStart(r2)), "stale");
  trees.repos.get("/shop")!.trees[0]!.branch = "main";
  studio.on = false;
  assert.equal(kind(await c.confirmStart(r2)), "off");
  assert.deepEqual([got(await c.board("/shop")).on, got(await c.board("/shop")).steps.length], [false, 0]);
  studio.on = true;
  world.desktop(S).setLevel("work");
  assert.equal(kind(await c.confirmStart(r2)), "access");
  world.desktop(S).setLevel("admin");
  world.down.add("lan"); world.down.add("tailscale");
  assert.equal(kind(await c.confirmStart(r2)), "unreachable");
  world.down.clear();
  world.desktop(S).removeDevice();
  assert.equal(kind(await c.confirmStart(r2)), "refused");
  assert.equal(posts().length, 0);
});

test("a command, hidden characters and another branch stay on the desktop", async () => {
  const { c, studio } = setup(), b = got(await c.board("/notes"));
  assert.equal(kind(await c.reviewStart(b, b.steps[0]!)), "desk");
  assert.equal(kind(await c.reviewStart(b, b.steps[1]!)), "stale");
  studio.finish("/notes", [rawStep("/notes", 0, "Tidy \u202egnihton", "", ""), rawStep("/notes", 1, "فهرست را مرتب می\u200cکند", "", ""), rawStep("/notes", 2, "x".repeat(5000), "", "")], 6);
  const now = got(await c.board("/notes")), all = await Promise.all(now.steps.map((s) => c.reviewStart(now, s)));
  assert.deepEqual(all.map((r) => r.ok), [false, true, false]);
  assert.equal(plain(now.steps[0]!.title), "Tidy gnihton");
  assert.equal([...plain(now.steps[2]!.title)].length, 301);
});

test("broken answers show nothing they shouldn't", async () => {
  const { c, studio } = setup(), good = rawStep("/shop", 0, "Fine", "", "");
  studio.finish("/shop", [null, 3, { ...good, title: 4 }, { ...good, id: "" }, { ...good, cwd: undefined }, { ...good, why: {}, effort: "huge" }, good], 7);
  const b = got(await c.board("/shop"));
  assert.deepEqual([b.steps.length, b.left, b.steps[0]!.why, b.steps[0]!.effort], [1, 6, "", "medium"]);
  studio.slots.set("/shop", { items: "no list" as unknown as unknown[], generated: 1 });
  assert.equal(kind(await c.board("/shop")), "desktop");
});

test("it can only read: one project, by name, and never a look, also while the desktop is at one", async () => {
  const { c, world, studio, asks } = setup(), b = got(await c.board("/shop")), r = got(await c.reviewStart(b, b.steps[1]!));
  assert.deepEqual(Object.keys(c).sort(), ["board", "confirmStart", "nodeId", "reviewStart"]);
  studio.looking.add("/shop");
  assert.equal(got(await c.board("/shop")).refreshing, true);
  got(await c.confirmStart(r));
  // Off the desktop's list, with the same access: nothing more is asked about it.
  const { projects } = world.desktop(S).spec;
  projects.splice(projects.indexOf("/shop"), 1);
  const n = asks.filter((x) => /\/next/.test(x.path)).length;
  assert.equal(kind(await c.board("/shop")), "not_found");
  assert.equal(kind(await c.confirmStart(r)), "not_found");
  assert.equal(asks.filter((x) => /\/next/.test(x.path)).length, n);
  assert.ok(asks.every((x) => x.method === "GET" && x.body === undefined));
  assert.deepEqual(studio.runs, []);
});

test("words already in New chat stay, and nothing goes to another desktop or a project it doesn't list", async () => {
  const { c } = setup(), b = got(await c.board("/shop")), r = got(await c.reviewStart(b, b.steps[1]!));
  const lists = (state = "online", project = "/shop", machine: string = S) => ({ machines: [{ id: S, name: "Studio", state, canStart: true }, { id: L, name: "Laptop", state: "online" }], projects: [{ machine, id: project }] });
  assert.equal(blocked(r, lists(), "admin", {}), null);
  assert.equal(blocked(r, lists(), "admin", { text: "  " }), null);
  assert.match(blocked(r, lists(), "admin", { text: "My own words" })!, /you wrote/);
  assert.match(blocked(r, lists(), "admin", { sending: true })!, /being started/);
  for (const [l, level] of [[lists("offline"), "admin"], [lists("removed"), "admin"], [lists(), "work"], [lists("online", "/notes"), "admin"], [lists("online", "/shop", L), "admin"], [{ machines: [], projects: [] }, "admin"]] as const) assert.ok(blocked(r, l, level, {}));
});

test("words", () => {
  assert.deepEqual([sayAge(null, 0), sayAge(1000, 1010), sayAge(0.1, 3600), sayAge(0.1, 86400 * 3), sayAge(9000, 10)], ["never", "just now", "1 hour ago", "3 days ago", "at a time this phone can't place"]);
  assert.match(sayStepsProblem({ kind: "off", message: "" }, "Studio"), /Settings ▸ AI/);
  assert.match(say.again("Studio"), /Next up on Studio.*REFRESH.*each project/);
  assert.match(say.why("Studio"), /can't start one/);
});
