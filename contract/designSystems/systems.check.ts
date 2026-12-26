/** The phone's side of a project's design system, over the mock desktops, and both held to what the real handlers said. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createDesktopClient, type LinkRequest, type NodeLink } from "../../shared/node/index.ts";
import { AT_DESKTOP, createDesignSystemsClient, effects, handedDoc, MAX, mayReview, mayUnlink, none, onlyThere, readFound, sayProblem, sourceOf, toAgents, type Place, type Sheet, type SystemProblem, type SystemResult } from "../../shared/designSystems/index.ts";
import { createDemoWorld, IDS } from "../mock/fixtures.ts";
import { addDesignSystems } from "./mock.ts";

interface Said { name: string; level: string; method: "GET" | "POST"; path: string; sent?: Record<string, unknown>; status: number; body: Record<string, unknown> }
const REAL = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { agents: Record<"before" | "after", Record<string, boolean>>; boundary: Record<string, Record<string, unknown>>; bold: Record<string, { pack: boolean; prompt: string }>; answers: Said[] };
const said = (name: string): Said => { const a = REAL.answers.find((x) => x.name === name); assert.ok(a, name); return a; };
const SHOP: Place = { chatId: IDS.longChat, project: "/shop", folder: "/home/you/work/shop" };
const UNLINK = "/node/api/chat/design-system-unlink", LOOK = "/node/api/chat/design-system";

function setup() {
  const world = createDemoWorld({ latencyMs: 0 }), mocks = addDesignSystems(world), on = (id: string) => createDesignSystemsClient(world.link, id);
  return { world, mocks, on, studio: on(IDS.studio), there: mocks.get(IDS.studio)!, writes: () => world.traffic.filter((r) => r.path === UNLINK).length };
}
const good = <T>(r: SystemResult<T>): T => { assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.problem)); return r.value; };
const bad = (r: SystemResult<unknown>): SystemProblem => { assert.ok(!r.ok); return r.problem; };
const why = (p: SystemProblem): string => (p.kind === "unavailable" ? `${p.kind} ${p.why}` : p.kind === "changed" ? `${p.kind} ${p.what}` : p.kind);
const kit = (s: Sheet) => { const l = s.found.links.find((x) => x.name === "Market kit"); assert.ok(l); return l; };

test("the desktop's own answers are read, and nothing is taken for another", async () => {
  const one = async (a: Said, id?: string) => {
    const asked: LinkRequest[] = [], place = said("where the chat stands");
    const link: NodeLink = { async request(r) { asked.push(r); return r.path === LOOK ? { status: a.status, body: a.body } : { status: 200, body: { session: { ...(place.body.session as object), id: id ?? String(a.sent!.session_id) } } }; } };
    return { asked, got: await createDesignSystemsClient(link, IDS.studio).read({ chatId: String(a.sent!.session_id), project: "/shop", folder: null }) };
  };
  const { asked, got } = await one(said("look")), { found } = good(got);
  assert.deepEqual(asked[0], { nodeId: IDS.studio, method: "POST", path: LOOK, body: said("look").sent });
  assert.deepEqual(found.systems.map((s) => s.kind), ["doc", "doc", "tailwind", "skill", "imported"]);
  assert.deepEqual([found.feel, found.avoid, found.left, found.totals], [["calm", "plain"], ["Purple gradients"], 0, { css: 1, components: 1, tokens: 5 }]);
  assert.deepEqual(found.links.map((l) => [l.source, l.partly, l.web]), [["/home/you/work/kit", false, false], ["https://design.example.com/kit/DESIGN.md", true, true]]);
  assert.ok(none(good((await one(said("look at a project with none"))).got).found));
  for (const [name, kind, reads] of [["off", "unavailable off", 1], ["look at work", "access", 1], ["look at run", "access", 1], ["a chat that is gone", "unavailable missing", 1], ["a chat with no folder", "unavailable folder", 2]] as const) {
    const r = await one(said(name));
    assert.deepEqual([why(bad(r.got)), r.asked.length], [kind, reads], name);
  }
  // From a worktree the very same: the main checkout's.
  assert.deepEqual(said("look from a worktree").body, said("look").body);
  assert.equal(why(bad((await one(said("look"), IDS.shortChat)).got)), "desktop");
});

test("what agents are given is what the page says", () => {
  const f = readFound(said("look").body)!, of = (path: string) => toAgents(f.systems.find((s) => s.path === path)!, f);
  assert.equal(handedDoc(f), "DESIGN.md");
  assert.deepEqual(REAL.agents.before, { "its rules": true, "older rules": false, kit: true, web: true, "imported by name": true, "imported text": true });
  assert.deepEqual(REAL.agents.after, { ...REAL.agents.before, kit: false, web: false });
  assert.match(of("DESIGN.md"), /are given/);
  assert.match(of("docs/styleguide.md"), /aren't given/);
  assert.match(of("design-system/till"), /its name.*Variables/);
});

test("the mock answers as the desktop does", async () => {
  const { world, there } = setup(), ask = (path: string, body: unknown) => world.link.request({ nodeId: IDS.studio, method: "POST", path, body });
  const same = async (name: string, chat: string, id?: string) => { const a = said(name), r = await ask(a.path, { session_id: chat, ...(id ? { id } : {}) }); assert.deepEqual([r.status, r.body], [a.status, a.body], name); };
  assert.deepEqual(Object.keys((await ask(LOOK, { session_id: IDS.longChat })).body as object).sort(), Object.keys(said("look").body).sort());
  await same("look at a project with none", IDS.shortChat);
  await same("a chat that is gone", "f".repeat(32));
  await same("unlink another repository's", IDS.shortChat, "00000000000000c1");
  await same("unlink the folder", IDS.longChat, "00000000000000c1");
  await same("unlink it again", IDS.longChat, "00000000000000c1");
  there.homeless.add(IDS.longChat);
  await same("a chat with no folder", IDS.longChat);
  world.desktop(IDS.studio).experimental = false;
  await same("off", IDS.longChat);
  await same("unlink while off", IDS.longChat, "00000000000000c1");
  for (const level of ["work", "run"] as const) {
    world.pairNow(IDS.studio, { network: "both", level, kind: "mine" });
    await same(`look at ${level}`, IDS.longChat);
    await same(`unlink at ${level}`, IDS.longChat, "00000000000000c1");
  }
});

test("an unlink is reviewed, sent once with that link alone, and read back", async () => {
  const { studio, world, there, writes, mocks } = setup(), sheet = good(await studio.read(SHOP)), l = kit(sheet);
  assert.equal(studio.review(sheet, "00000000000000c9"), null);
  const review = studio.review(sheet, l.id)!;
  assert.match(effects("Studio").join(" "), /main checkout and its worktrees.*keep theirs.*No message.*No file changes.*just before this arrives.*no plan/);
  assert.equal(writes(), 0);
  const [a, b] = await Promise.all([studio.unlink(review, { confirmed: true }), studio.unlink(review, { confirmed: true })]);
  assert.deepEqual([good(a).seen, bad(b).kind, writes()], [true, "invalid", 1]);
  assert.deepEqual(world.traffic.filter((r) => r.path === UNLINK).map((r) => [r.nodeId, r.body]), [[IDS.studio, { session_id: IDS.longChat, id: "00000000000000c1" }]]);
  assert.deepEqual(there.systems["/shop"]!.links.map((x) => x.id), ["00000000000000c2"]);
  assert.equal(mocks.get(IDS.laptop)!.systems["/shop"]!.links.length, 1, "the project of that name on another desktop keeps its own");
  // Nothing but these was ever asked, so no chat, prompt, setting or file route.
  assert.deepEqual([...new Set(world.traffic.map((r) => r.path.replace(/sessions\/\w+/, "sessions/…")))].sort(), ["/node/api/chat/design-system", UNLINK, "/node/api/sessions/…?tail=1", "/node/info"].sort());
});

test("nothing is sent when anything moved since the review", async () => {
  type Set = ReturnType<typeof setup>;
  const cases: [string, (s: Set) => void, string][] = [
    ["linked again", (s) => { s.there.systems["/shop"]!.links[0]!.at++; }, "changed link"],
    ["points elsewhere", (s) => { s.there.systems["/shop"]!.links[0]!.source = "/home/you/work/other"; }, "changed link"],
    ["removed there", (s) => { s.there.systems["/shop"]!.links.shift(); }, "changed link"],
    ["access lowered", (s) => s.world.pairNow(IDS.studio, { network: "both", level: "work", kind: "mine" }), "access"],
    ["unpaired there", (s) => s.world.desktop(IDS.studio).removeDevice(), "refused"],
    ["Experimental off", (s) => { s.world.desktop(IDS.studio).experimental = false; }, "unavailable off"],
    ["offline", (s) => { s.world.down.add("lan"); }, "unreachable"],
    ["another machine", (s) => { s.world.impostors.add(IDS.studio); }, "wrong_machine"],
    ["chat moved to another project", (s) => { s.there.moved[IDS.longChat] = { project: "/notes", cwd: "/home/you/work/notes" }; }, "changed chat"],
    ["chat moved to another folder", (s) => { s.there.moved[IDS.longChat] = { cwd: "/home/you/work/trees/other" }; }, "changed chat"],
    ["chat runs elsewhere now", (s) => { s.there.moved[IDS.longChat] = { node: JSON.stringify({ id: IDS.laptop }) }; }, "elsewhere"],
    ["answer it can't read", (s) => { s.there.instead = { status: 200, body: { systems: "all" } }; }, "desktop"],
  ];
  for (const [name, change, kind] of cases) {
    const s = setup(), sheet = good(await s.studio.read(SHOP)), review = s.studio.review(sheet, kit(sheet).id)!;
    change(s);
    assert.equal(why(bad(await s.studio.unlink(review, { confirmed: true }))), kind, name);
    assert.equal(s.writes(), 0, name);
    assert.equal(bad(await s.studio.unlink(review, { confirmed: true })).kind, "invalid", `${name}: a review is good for one yes`);
  }
});

test("an unlink nobody heard back from is said to be unknown, and never repeated", async () => {
  for (const lost of ["reply", "request"] as const) {
    const s = setup(), sheet = good(await s.studio.read(SHOP)), review = s.studio.review(sheet, kit(sheet).id)!;
    s.world.lose(lost, (r) => r.path === UNLINK);
    const p = bad(await s.studio.unlink(review, { confirmed: true }));
    assert.equal(p.kind, "uncertain");
    assert.match(sayProblem(p, "Studio"), /may or may not.*Nothing is sent again/);
    assert.equal(s.world.traffic.filter((r) => r.path === UNLINK).length, 1);
    assert.equal(s.there.systems["/shop"]!.links.length, lost === "reply" ? 1 : 2);
  }
  const s = setup(), sheet = good(await s.studio.read(SHOP)), review = s.studio.review(sheet, kit(sheet).id)!;
  s.there.before = () => { s.there.systems["/shop"]!.links.shift(); };
  assert.equal(why(bad(await s.studio.unlink(review, { confirmed: true }))), "changed link");
});

test("projects of one name, other places and a late answer stay apart", async () => {
  const { world, on, studio } = setup();
  world.pairNow(IDS.laptop, { network: "tailscale", level: "admin", kind: "mine" });
  world.desktop(IDS.laptop).experimental = true;
  const here = good(await studio.read(SHOP)), laptop = on(IDS.laptop), other = good(await laptop.read({ ...SHOP, chatId: IDS.laptopChat }));
  assert.notEqual(kit(here).id, kit(other).id);
  assert.equal(laptop.review(here, kit(here).id), null, "a sheet of one desktop is no review on another");
  assert.equal(bad(await laptop.unlink(studio.review(here, kit(here).id)!, { confirmed: true })).kind, "invalid");
  assert.equal(why(bad(await studio.read({ ...SHOP, folder: "/home/you/work/trees/other" }))), "changed chat");
  assert.equal(why(bad(await studio.read({ ...SHOP, chatId: IDS.mirrorChat }))), "elsewhere");
  assert.equal(bad(await studio.read({ ...SHOP, chatId: "../accounts" })).kind, "invalid");
  assert.deepEqual([mayReview("admin"), mayReview("work"), mayReview("run"), mayReview(null)], [true, false, false, false]);
});

test("hostile and oversized answers are cut, counted and stay text", async () => {
  const { studio } = setup(), { found } = good(await studio.read({ chatId: IDS.editorChat, project: "/labs/weather", folder: null }));
  assert.deepEqual([found.systems.map((s) => s.kind), found.left], [["other"], 1]);
  assert.equal(found.colors.length, 1, "a colour is # and digits, never an address");
  assert.ok(found.colors[0]!.name.length <= 80 && found.links[0]!.source.length <= 300 && found.links[0]!.partly);
  assert.doesNotMatch(found.links[0]!.name, /[\n\u202e]/);
  const base = said("look").body, link = { id: "00000000000000c1", name: "x", source: "/a", url: false, at: 1 };
  const many = readFound({ ...base, systems: Array.from({ length: 5000 }, (_, i) => ({ kind: "doc", name: `d${i}`, path: `d${i}.md` })), components: Array.from({ length: 5000 }, (_, i) => ({ name: `C${i}`, path: "" })), css_total: -1, tokens_total: "9" })!;
  assert.deepEqual([many.systems.length, many.left, many.components.length, many.totals], [MAX.systems, 5000 - MAX.systems, MAX.components, { css: 1, components: 5000, tokens: 0 }]);
  assert.equal(readFound({ ...base, links: [link, link] }), null);
  assert.equal(readFound({ ...base, links: [{ ...link, id: "../x" }] })!.left, 1);
  for (const x of [null, [], {}, { ...base, links: null }, { ...base, colors: 4 }]) assert.equal(readFound(x), null);
  assert.deepEqual(sourceOf("https://me:pw@x.example.com/a.md?token=1#k"), { source: "https://x.example.com/a.md", partly: true });
  assert.equal(AT_DESKTOP.length, 5);
});

test("only a link whose removal ends with its own row is taken off from here", async () => {
  const b = REAL.boundary;
  // A folder: the row may carry a newer name and time, and nothing beside it goes.
  assert.deepEqual(b["the same folder linked again"], { "same id": true, "what differs": ["at", "name"], status: 200, "left in the shop": 1, "other links as before": true, "files as before": true });
  assert.deepEqual([b["the same folder, another checkout"], b["one folder written two ways"]], [{ "same id": false }, { "same id": false, status: 200, "agents still get it": true }]);
  // What is refused on arrival changes nothing there.
  for (const [name, status] of [["access lowered", 403], ["Experimental off", 409], ["the chat moved to another repository", 404]] as const) assert.deepEqual(b[name], { status, "links as before": true }, name);
  // An address: the copy that goes isn't the one there was, or a link made at that moment is left without one.
  assert.deepEqual(b["the same address linked again"], { "copy at arrival": "# Second text\n", status: 200, "copy after": null });
  assert.deepEqual(b["the same address linked while it is taken off"], { status: 200, "listed after": true, "copy after": null, "agents are told": true });
  const { studio, writes } = setup(), sheet = good(await studio.read(SHOP)), web = sheet.found.links.find((l) => l.web)!;
  assert.equal(studio.review(sheet, web.id), null);
  assert.match(onlyThere(web, "Studio")!, /deletes the copy/);
  assert.equal(onlyThere(kit(sheet), "Studio"), null);
  assert.equal(bad(await studio.unlink({ sheet, link: web }, { confirmed: true })).kind, "invalid", "nor by a review made up by hand");
  assert.equal(writes(), 0);
  const base = said("look").body, one = (x: object) => readFound({ ...base, links: [{ id: "00000000000000c1", name: "x", source: "/a", url: false, at: 1, ...x }] })!.links[0]!;
  assert.deepEqual([{}, { url: true }, { url: undefined }, { url: "no" }, { source: "https://x.example.com/a.md" }, { source: "/a\u202eb" }, { source: `/${"a".repeat(400)}` }].map((x) => mayUnlink(one(x))), [true, false, false, false, false, false, false]);
});

test("a folder linked again just before the request arrives goes too, once, and the page then shows the list as it is", async () => {
  const s = setup(), sheet = good(await s.studio.read(SHOP)), review = s.studio.review(sheet, kit(sheet).id)!;
  s.there.before = () => { const l = s.there.systems["/shop"]!.links; l[0] = { ...l[0]!, name: "Kit, once more", at: l[0]!.at + 60 }; };
  const end = good(await s.studio.unlink(review, { confirmed: true }));
  assert.deepEqual([end.seen, end.sheet!.found.links.map((l) => l.id), s.writes()], [true, ["00000000000000c2"], 1]);
});

test("Bold: without the design pack the desktop drops it without a word, so #68 refuses it first", async () => {
  const b = REAL.bold;
  assert.equal(b["pack off, Bold lit"]!.prompt, b["pack off, Bold not lit"]!.prompt);
  assert.match(b["pack on, Bold lit"]!.prompt, /^\/mystical-design:design-first Bold run: you lit BOLD\./);
  assert.doesNotMatch(b["pack on, Bold not lit"]!.prompt, /BOLD/);
  for (const pack of [false, true]) {
    const sent: LinkRequest[] = [];
    const link: NodeLink = { async request(r) {
      sent.push(r);
      const sub = r.path.replace("/node/api/", "");
      if (sub.startsWith("flow?")) return { status: 200, body: { flow: null, past: [], set: {}, pack } };
      if (sub.startsWith("sessions/")) return { status: 200, body: { session: { id: IDS.longChat, project: "/shop", node: null }, turns: [], events: [], next_cursor: 0, now: 0 } };
      return { status: 200, body: { job_id: "ab".repeat(16), session_id: IDS.longChat } };
    } };
    const r = await createDesktopClient(link, IDS.studio).send({ chatId: IDS.longChat, project: "/shop", prompt: "Make it calmer", key: "draft-0001", flow: { id: "design", by: "you", bold: true, run: null } });
    const runs = sent.filter((x) => x.method === "POST");
    if (pack) assert.deepEqual([r.ok, runs.length, (runs[0]!.body as { bold?: boolean }).bold], [true, 1, true]);
    else assert.deepEqual([r.ok, !r.ok && r.problem.kind, runs.length], [false, "conflict", 0]);
  }
});
