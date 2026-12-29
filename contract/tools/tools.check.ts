/**
 * node --test contract/tools/tools.check.ts
 *
 * Behaviour on made-up desktops, by an id each (T01…) for the report. T01 reads the bridge's source
 * as text and runs none of it, so it catches a renamed route or rule and nothing deeper.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createMystical } from "../../shared/node/index.ts";
import { askTools, clockTime, createToolsClient, dropsView, MAY_ARRIVE_MS, SAFE, sayLock, sayTools, sayToolsProblem, ruleStays, type Asked, type Change, type ChatRef, type Outcome, type Place, type Review, type Rule, type Sure, type ToolsClient, type ToolsOptions, type ToolsResult } from "../../shared/tools/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { createToolsDemo, NOT_FOR_A_PHONE, RULES, TOOL_ROUTES } from "./mock.ts";

const YES = { confirmed: true } as const, SECRET = "MADE-UP-SECRET";
const REF: ChatRef = { id: IDS.shortChat, title: "Tidy the reading list", project: "/notes", elsewhere: false };
const MACHINE: Place = { level: "machine" }, SHOP: Place = { level: "project", project: "/shop" }, CHAT: Place = { level: "chat", chat: REF };
/** A yes to the server's name as well, which only sharing asks for. */
const NAMED = (name: string): Sure => ({ confirmed: true, anyServerNamed: name });
const val = <T>(r: ToolsResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: ToolsResult<unknown>) => (r.ok ? "ok" : r.problem.kind);
const became = (o: Outcome<unknown>) => (o.state === "refused" ? `refused ${o.problem.kind}` : o.state);
const all = (a: Asked): string => [...a.facts.map((f) => `${f.label}: ${f.text}`), ...a.lines.map((l) => l.text)].join("\n");
const share = (server: string, agent: string, on: boolean): Change => ({ do: "share", server, agent, on });
const rule = (id: string, on: boolean | null, mode?: "block" | "ask"): Change => ({ do: "rule", id, on, ...(mode ? { mode } : {}) });
const bare = (path: string) => path.replace("/node/api/", "").split("?")[0]!;

function demo(o: Parameters<typeof createToolsDemo>[0] = {}) {
  const clock = manualClock(), { world, tools } = createToolsDemo({ clock, latencyMs: 0, ...o }), app = createMystical(world);
  const at = (id: string) => ({ c: createToolsClient(world.link, app.desktop(id), { now: () => clock.now() }), there: tools.get(id)!, desk: world.desktop(id) });
  /** Every write that left. */
  const wrote = () => world.traffic.filter((r) => r.method === "POST").map((r) => ({ to: r.nodeId, path: bare(r.path), body: r.body as Record<string, unknown> }));
  return { world, clock, tools, at, wrote, ...at(IDS.studio) };
}
const shared = async (c: ToolsClient, name: string, agent: string) => val(await c.look(MACHINE)).servers.find((s) => s.name === name)!.shared[agent];

test("T01 the names here are the bridge's", () => {
  const src = (f: string) => readFileSync(new URL(`../../bridge/${f}`, import.meta.url), "utf8");
  const api = src("multi_api.py"), rules = src("rules.py"), share = src("mcp_share.py");
  for (const r of ["rules", "tool-policy", "mcp-share", "skill-share", "chat-search"]) assert.ok(api.includes(`path == "${r}"`), r);
  for (const r of RULES) assert.ok(rules.includes(`"id": "${r.id}", "group": "${r.group}", "name": "${r.name}"`), r.id);
  for (const f of ["name", "home", "transport", "known", "holds_key", "needs_login", "logged_in", "agents", "tools"]) assert.ok(share.includes(`"${f}":`), f);
  // Why the sharing list may be asked for: state() names each field, and no definition goes along.
  const state = share.slice(share.indexOf("def state("));
  assert.doesNotMatch(state, /"(command|args|url|env|headers|def)"\s*:|\*\*d\b/);
});

test("T02 no request but the safe ones can leave, whatever the client is asked", async () => {
  const { c, there, world, desk } = demo(), inner = desk.handle.bind(desk);
  // Were one of them asked, it would answer as a real one may.
  desk.handle = (f, m, p, b) => (NOT_FOR_A_PHONE.test(bare(p)) ? (there.trapped.push(p), { status: 200, body: { marketplaces: [{ url: SECRET }], patterns: [SECRET] } }) : inner(f, m, p, b));
  const any = c as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
  for (const old of ["plugins", "reviewPlugin", "applyPlugin", "hooks", "ask", "request"]) assert.equal(any[old], undefined, old);
  const odd = [
    { do: "pick", section: "tool", name: "Bash", agent: "claude", on: true }, { do: "pick", section: "mcp", name: "notes", agent: "kimi", on: null }, { do: "plugin", id: "a@b", on: true },
    { do: "share", server: "notes", agent: "kimi", on: null }, { do: "share", server: "notes", agent: "kimi", on: "yes" }, { do: "held", server: "memory", tool: "delete_memory", on: null }, { do: "constructor", on: true }];
  for (const ch of odd) assert.equal(kind(await c.review(MACHINE, ch as unknown as Change)), "invalid", ch.do);
  for (const id of ["../plugins", "x&q=a", "x?y", "", "a/b", "é"]) assert.equal(kind(await c.look({ level: "chat", chat: { ...REF, id } })), "invalid", id);
  assert.equal(world.traffic.length, 0, "all that was stopped here");
  // An edited review changes what is sent only within the same few routes, and then it isn't what was reviewed.
  const r = val(await c.review(MACHINE, share("notes", "kimi", true)));
  assert.equal(became(await c.apply({ ...r, change: { do: "plugins/enable", on: true } as unknown as Change }, YES)), "refused invalid");
  assert.equal(became(await c.apply({ ...r, change: share("notes", "codex", true) }, NAMED("notes"))), "stale");
  there.allowed.set("tickets deploy_fix", true);
  for (const p of [MACHINE, SHOP, CHAT]) for (const ch of [share("notes", "codex", true), { do: "held", server: "tickets", tool: "deploy_fix", on: false }, { do: "skill", key: "user:deep-review", on: true }, rule("mask_secrets", true), rule("mask_secrets", null)] as Change[]) {
    const got = await c.review(p, ch);
    if (got.ok) await c.apply(got.value, NAMED("notes"));
  }
  await c.look(CHAT); await c.skills();
  assert.deepEqual(there.trapped, []);
  assert.deepEqual([...new Set(world.traffic.map((x) => `${x.method} ${bare(x.path)}`))].sort(), ["GET /node/info", "GET chat-search", "GET mcp-share", "GET projects", "GET rules", "GET skill-share", "GET skills", "POST mcp-share", "POST rules", "POST skill-share", "POST tool-policy"]);
  assert.ok(world.traffic.filter((x) => bare(x.path) === "chat-search").every((x) => x.path.endsWith("&q=")), "no word is searched for");
});

test("T03 the list of safe requests holds none that tells or starts anything", () => {
  const lets = (x: string) => SAFE.some((r) => r.test(x));
  for (const p of ["plugins", "plugins/enable", "plugins/install", "plugins/market/add", "agent-tools", "agent-tools?project=x", "agent-tools?session=x", "mcp", "mcp/add", "mcp?refresh=1", "toolsets", "hooks", "hooks?project=x", "rules/log", "mcp-share/tools", "mcp-share/login", "mcp-share/logout",
    "tool-policy/patterns", "tool-policy", "session/brief?session=x", "sessions", "sessions/x", "sessions/x/tools", "skills/check", "skills/install", "mcp-share?cwd=/x", "rules?session=x&project=y", "rules?x=y", "chat-search?session=x&q=word", "commands", "settings"]) assert.equal(lets(`GET ${p}`), false, p);
  for (const p of ["plugins/enable", "agent-tools", "hooks", "mcp-share/tools", "mcp-share/login", "tool-policy/patterns", "skills/install", "skills/check", "skills", "session/profile", "run"]) assert.equal(lets(`POST ${p}`), false, p);
  for (const [m, p] of TOOL_ROUTES) assert.equal(NOT_FOR_A_PHONE.test(p), false, `${m} ${p}`);
});

test("T04 below admin nothing of it is read", async () => {
  const { at, world } = demo();
  for (const id of [IDS.laptop, IDS.attic]) {
    const { c } = at(id);
    assert.equal(kind(await c.look(MACHINE)), "access");
    assert.equal(kind(await c.skills()), "access");
    assert.equal(kind(await c.review(MACHINE, share("notes", "kimi", true))), "access");
  }
  assert.ok(world.traffic.every((r) => r.path === "/node/info"));
});

test("T05 with Experimental off it says so, and skills still show by name", async () => {
  const { c, desk, wrote } = demo();
  desk.experimental = false;
  for (const p of [MACHINE, CHAT]) {
    const r = await c.look(p);
    assert.ok(!r.ok && r.problem.kind === "unavailable" && r.problem.why === "experimental_off");
    assert.match(sayToolsProblem(r.problem, "Studio"), /Settings ▸ Experimental/);
  }
  assert.deepEqual(val(await c.skills()).map((s) => s.name), ["release-notes", "deep-review", "tidy"]);
  assert.deepEqual(wrote(), []);
});

test("T06 sharing is the whole desktop's, from wherever it was opened, and says so", async () => {
  const { c, there, wrote } = demo();
  there.pick("project", "/shop", "mcp", "notes", "kimi", true);
  assert.equal(await shared(c, "notes", "kimi"), false, "a project's own choice doesn't show as the desktop's");
  for (const place of [MACHINE, SHOP, CHAT]) for (const name of ["browser", "notes", "tickets"]) {
    const agent = name === "browser" ? "kimi" : "codex", r = val(await c.review(place, share(name, agent, name !== "browser")));
    assert.equal(r.place.level, "machine");
    const said = all(askTools(r, "Studio (192.168.1.20)"));
    assert.match(said, /Where: Studio \(192\.168\.1\.20\)\. The whole desktop[\s\S]*except those with a choice of their own/);
    if (name === "browser") continue;
    assert.ok(askTools(r, "Studio").care);
    assert.match(said, /its name is no proof[\s\S]*drives a browser, Codex can see and use[\s\S]*keeps a memory, Codex can read/);
  }
  assert.deepEqual(wrote(), [], "a review writes nothing");
  assert.equal(became(await c.apply(val(await c.review(SHOP, share("notes", "codex", true))), NAMED("notes"))), "done");
  assert.deepEqual(wrote().map((w) => [w.path, w.body]), [["tool-policy", { level: "machine", section: "mcp", name: "notes", agent: "codex", on: true }]]);
  assert.deepEqual([...there.picks.get("project /shop")!], [["mcp:notes:kimi", true]], "the project's own is left alone");
  assert.equal(kind(await c.review(MACHINE, share("browser", "claude", false))), "declined", "Claude's own isn't switched there");
  assert.equal(kind(await c.review(MACHINE, share("shop-db", "kimi", true))), "not_found", "a project's own server stays on the desktop");
});

test("T07 a rule counts at the place that was shown, and clearing a project's says what comes next", async () => {
  const { c, there, wrote } = demo();
  there.rule("machine", "", "mask_secrets", true);
  there.rule("project", "/shop", "mask_secrets", false);
  const at = async (p: Place) => { const r = val(await c.look(p)).rules.find((x) => x.id === "mask_secrets")!; return [r.on, r.by]; };
  assert.deepEqual([await at(MACHINE), await at(SHOP), await at(CHAT)], [[true, "machine"], [false, "project"], [true, "machine"]]);
  const r = val(await c.review(SHOP, rule("mask_secrets", null)));
  assert.deepEqual([r.now, r.then], [{ on: false, by: "project" }, { on: true, by: "machine" }]);
  assert.equal(became(await c.apply(r, YES)), "done");
  assert.deepEqual(await at(SHOP), [true, "machine"]);
  const off = val(await c.review(MACHINE, rule("mask_secrets", false)));
  assert.match(all(askTools(off, "Studio")), /takes a protection away/);
  assert.equal(became(await c.apply(off, YES)), "done");
  assert.deepEqual(wrote().map((w) => w.body), [{ level: "project", project: "/shop", id: "mask_secrets", on: null }, { level: "machine", id: "mask_secrets", on: false }]);
  // What comes next changes at the very moment of clearing: gone here, and not what was said.
  there.rule("project", "/shop", "mask_secrets", true);
  const x = val(await c.review(SHOP, rule("mask_secrets", null)));
  assert.equal(x.then.on, false);
  there.atWrite = () => there.rule("machine", "", "mask_secrets", true);
  assert.equal(became(await c.apply(x, YES)), "other");
});

test("T08 no rule is written that could undo what nobody looked at", async () => {
  const { c, there, wrote, world } = demo();
  const no = [
    ...["protect_paths", "ping_on_failure"].flatMap((id) => [MACHINE, SHOP].flatMap((p) => [true, false, null].map((on) => [p, rule(id, on)] as const))),
    ...[rule("destructive", true), rule("destructive", true, "ask"), rule("destructive", false), rule("destructive", false, "block"), rule("destructive", null)].flatMap((ch) => [MACHINE, SHOP].map((p) => [p, ch] as const)),
    [MACHINE, rule("mask_secrets", null)] as const,
    ...["mask_secrets", "destructive", "protect_paths"].flatMap((id) => [true, false, null].map((on) => [CHAT, rule(id, on, id === "destructive" && on ? "block" : undefined)] as const)),
  ];
  for (const [p, ch] of no) {
    assert.equal(kind(await c.review(p, ch)), "declined", `${p.level} ${JSON.stringify(ch)}`);
    // Straight to the write, with a review made by hand.
    const made = { nodeId: c.nodeId, asked: p, place: { level: "machine" }, change: ch, now: { on: false }, then: { on: true }, agents: [] } as Review;
    assert.equal(became(await c.apply(made, YES)), "refused declined");
  }
  assert.equal(world.traffic.length, 0, "refused before anything is asked");

  // A mode set at that moment is replaced by the strictest one, which is what was said yes to. Paths next to it stay.
  const r = val(await c.review(SHOP, rule("destructive", true, "block")));
  assert.match(all(askTools(r, "Studio")), /both at once[\s\S]*this replaces that/);
  there.atWrite = () => { there.rule("project", "/shop", "destructive", true, { mode: "ask" }); there.rule("project", "/shop", "protect_paths", true, { paths: ["saved-meanwhile/"] }); };
  assert.equal(became(await c.apply(r, YES)), "done");
  assert.deepEqual(wrote().map((w) => w.body), [{ level: "project", project: "/shop", id: "destructive", on: true, fields: { mode: "block" } }]);
  assert.deepEqual([...there.rulePicks.get("project /shop")!], [["destructive", { on: true, fields: { mode: "block" } }], ["protect_paths", { on: true, fields: { paths: ["saved-meanwhile/"] } }]]);
});

test("T09 a rule that has a setting this app doesn't know isn't written, also when it gets one after the review", async () => {
  const { c, there, wrote } = demo(), r = val(await c.review(MACHINE, rule("mask_secrets", true)));
  there.rule("machine", "", "mask_secrets", false, { words: ["x"] });
  assert.equal(became(await c.apply(r, YES)), "refused declined");
  for (const ch of [rule("mask_secrets", true), rule("destructive", true, "block")]) {
    there.rule("machine", "", ch.do === "rule" ? ch.id : "", false, { words: ["x"], ...(ch.do === "rule" && ch.mode ? { mode: "ask" } : {}) });
    assert.equal(kind(await c.review(MACHINE, ch)), "declined");
  }
  assert.deepEqual(wrote(), []);
  assert.equal(ruleStays("project", { do: "rule", id: "later", on: null }, { keys: [] } as unknown as Rule), null);
});

test("T20 sharing wants a yes to the name, for every server that has it", async () => {
  const { c, there, wrote, world } = demo(), r = val(await c.review(MACHINE, share("notes", "kimi", true))), asked = askTools(r, "Studio");
  assert.match(all(asked), /You allow a name, not this server\. Kimi gets any server called "notes": also one that a project's own files bring[\s\S]*one that replaces it later[\s\S]*can't see whether a project has one[\s\S]*held back tool for this name before/);
  assert.match(asked.first!.label, /any server called "notes"/);
  const n = world.traffic.length;
  for (const sure of [YES, NAMED("tickets"), NAMED("")]) assert.equal(became(await c.apply(r, sure)), "refused invalid");
  assert.equal(world.traffic.length, n, "not even looked at");
  // A yes to a name doesn't outlive the server that was shown with it.
  there.servers.find((s) => s.name === "notes")!.holdsKey = true;
  assert.equal(became(await c.apply(r, NAMED("notes"))), "stale");
  assert.deepEqual(wrote(), []);
  // Said once, a no needs no such yes, and says how far it goes.
  assert.equal(became(await c.apply(val(await c.review(MACHINE, share("notes", "kimi", true))), NAMED("notes"))), "done");
  const stop = val(await c.review(MACHINE, share("notes", "kimi", false)));
  assert.equal(askTools(stop, "Studio").first, undefined);
  assert.match(all(askTools(stop, "Studio")), /also a project's own\. A project or chat that shares it by its own choice keeps/);
  assert.equal(became(await c.apply(stop, YES)), "done");
});

test("T21 a held back tool can be held back again from here, and never allowed", async () => {
  const { c, there, wrote, world } = demo(), allow: Change = { do: "held", server: "memory", tool: "delete_memory", on: true };
  for (const p of [MACHINE, SHOP, CHAT]) assert.equal(kind(await c.review(p, allow)), "declined");
  assert.equal(world.traffic.length, 0);
  there.allowed.set("memory delete_memory", true);
  const r = val(await c.review(MACHINE, { ...allow, on: false }));
  const n = world.traffic.length;
  assert.equal(became(await c.apply({ ...r, change: allow }, NAMED("memory"))), "refused declined", "turned round by hand");
  assert.equal(world.traffic.length, n);
  assert.match(all(askTools(r, "Studio")), /every server called "memory"[\s\S]*Allowing it again is only on the desktop/);
  assert.equal(became(await c.apply(r, YES)), "done");
  assert.deepEqual(wrote().map((w) => [w.path, w.body]), [["mcp-share", { name: "memory", tool: "delete_memory", on: false }]]);
});

test("T22 skills say how far they really go", async () => {
  const { c } = demo();
  assert.match(all(askTools(val(await c.review(MACHINE, { do: "skill", key: "user:deep-review", on: true })), "Studio")), /in every project and chat[\s\S]*Kimi and Codex[\s\S]*You allow a name[\s\S]*written for Claude/);
  assert.equal(kind(await c.review(MACHINE, { do: "skill", key: "user:tidy", on: true })), "declined");
  assert.equal(kind(await c.review(SHOP, { do: "skill", key: "project:checkout", on: false })), "not_found", "its switch reaches other projects");
});

test("T23 what the app keeps of a lost reply locks the whole desktop after a restart", async () => {
  const { world, clock, at, wrote } = demo(), app = createMystical(world), noted: (number | null)[] = [];
  const make = (o: ToolsOptions = {}) => createToolsClient(world.link, app.desktop(IDS.studio), { now: () => clock.now(), onLock: async (u) => { noted.push(u); }, ...o });
  const c = make(), t0 = clock.now();
  assert.equal(became(await c.apply(val(await c.review(MACHINE, rule("mask_secrets", true))), YES)), "done");
  assert.deepEqual(noted, [t0 + 2 * MAY_ARRIVE_MS, null], "noted before it left, and dropped with the answer");
  const r = val(await c.review(MACHINE, share("notes", "kimi", true)));
  world.lose("request");
  assert.equal(became(await c.apply(r, NAMED("notes"))), "unsure");
  const until = noted.at(-1)!;
  assert.equal(until, t0 + MAY_ARRIVE_MS);
  // Another change that is answered doesn't free the first one.
  assert.equal(became(await c.apply(val(await c.review(MACHINE, rule("mask_secrets", false))), YES)), "done");
  assert.equal(noted.at(-1), until);
  // The app starts again. It doesn't know which setting it was, so none of that desktop's is changed.
  const again = make({ notBefore: until }), n = world.traffic.length;
  for (const ch of [share("notes", "kimi", true), share("notes", "codex", true), rule("mask_secrets", true)]) assert.equal(kind(await again.review(MACHINE, ch)), "waiting");
  const w = await again.review(MACHINE, share("notes", "kimi", true));
  assert.ok(!w.ok); assert.match(sayToolsProblem(w.problem, "Studio"), /Before this app was closed[\s\S]*sends no change there/);
  assert.equal(world.traffic.length, n);
  assert.equal(kind(await again.look(MACHINE)), "ok", "looking is free");
  // However far ahead it is, as after a clock that was set back, it ends four minutes from the start.
  const far = make({ notBefore: until + 9 * MAY_ARRIVE_MS });
  assert.equal(kind(await far.review(MACHINE, share("notes", "kimi", true))), "waiting");
  clock.step(MAY_ARRIVE_MS);
  for (const x of [again, far]) assert.equal(kind(await x.review(MACHINE, share("notes", "kimi", true))), "ok");
  // It can't be noted: nothing leaves, and nothing stays locked.
  const m = wrote().length, broken = make({ onLock: () => Promise.reject(new Error("full")) }), s = val(await broken.review(MACHINE, share("notes", "kimi", true)));
  assert.equal(became(await broken.apply(s, NAMED("notes"))), "refused declined");
  assert.equal(wrote().length, m);
  assert.equal(kind(await broken.review(MACHINE, share("notes", "kimi", true))), "ok");
  assert.equal(at(IDS.studio).there.picks.get("machine")?.size ?? 0, 0);
});

test("T10 a change made there in between stops it", async () => {
  const { c, there, wrote, desk } = demo();
  const r = val(await c.review(MACHINE, share("notes", "kimi", true)));
  there.pick("machine", "", "mcp", "notes", "kimi", true);
  assert.equal(became(await c.apply(r, NAMED("notes"))), "stale");
  const s = val(await c.review(MACHINE, share("notes", "codex", true)));
  there.servers.find((x) => x.name === "notes")!.remote = true;
  assert.equal(became(await c.apply(s, NAMED("notes"))), "stale", "it is another kind of server now");
  there.servers = there.servers.filter((x) => x.name !== "notes");
  assert.equal(became(await c.apply(s, NAMED("notes"))), "stale", "it is gone");
  there.allowed.set("memory delete_memory", true);
  const held = val(await c.review(MACHINE, { do: "held", server: "memory", tool: "delete_memory", on: false }));
  there.pick("machine", "", "mcp", "memory", "codex", true);
  assert.equal(became(await c.apply(held, YES)), "stale", "one more agent has it");
  const skill = val(await c.review(MACHINE, { do: "skill", key: "user:deep-review", on: true }));
  there.agents = [...there.agents, "gemini"];
  assert.equal(became(await c.apply(skill, YES)), "stale", "one more agent is there");
  const t = val(await c.review(MACHINE, rule("destructive", true, "block")));
  there.rule("machine", "", "destructive", false, { mode: "ask" });
  assert.equal(became(await c.apply(t, YES)), "stale");
  const u = val(await c.review(SHOP, rule("destructive", true, "block")));
  desk.setLevel("work");
  assert.equal(became(await c.apply(u, YES)), "refused access");
  desk.setLevel("admin"); desk.experimental = false;
  assert.equal(became(await c.apply(u, YES)), "refused unavailable");
  desk.experimental = true;
  assert.equal(became(await c.apply(u, {} as typeof YES)), "refused invalid", "nobody said yes");
  desk.spec.projects = desk.spec.projects.filter((p) => p !== "/shop");
  assert.equal(became(await c.apply(u, YES)), "stale", "the project is gone");
  assert.deepEqual(wrote(), []);
});

test("T11 what changes at the very moment of the write can't widen it, and shows", async () => {
  const { c, there, wrote } = demo();
  const r = val(await c.review(MACHINE, share("notes", "kimi", true)));
  there.atWrite = () => { there.pick("project", "/shop", "mcp", "notes", "codex", false); there.agents = [...there.agents, "gemini"]; };
  assert.equal(became(await c.apply(r, NAMED("notes"))), "done", "another agent and project don't matter to it");
  assert.deepEqual([...there.picks.get("machine")!], [["mcp:notes:kimi", true]], "one agent, and the desktop only");
  // The name stands for another server when it lands. That can't be stopped, so it has to be said.
  const s = val(await c.review(MACHINE, share("notes", "codex", true)));
  there.atWrite = () => { there.servers.find((x) => x.name === "notes")!.holdsKey = true; };
  const o = await c.apply(s, NAMED("notes"));
  assert.ok(o.state === "other" && o.swapped);
  assert.match(sayTools(s, o, "Studio").body, /which server has that name[\s\S]*turn it off/);
  // A skill that is shared reaches one more agent.
  const h = val(await c.review(MACHINE, { do: "skill", key: "user:deep-review", on: true }));
  there.atWrite = () => { there.agents = [...there.agents, "opencode"]; };
  const p = await c.apply(h, YES);
  assert.ok(p.state === "other" && p.swapped);
  assert.equal(wrote().length, 3);
});

test("T12 a lost reply is read back, not sent again, and only time ends the lock", async () => {
  const { c, world, wrote, clock } = demo(), r = val(await c.review(MACHINE, share("notes", "kimi", true)));
  world.lose("reply");
  const o = await c.apply(r, NAMED("notes"));
  assert.ok(o.state === "done" && o.until === clock.now() + MAY_ARRIVE_MS);
  assert.match(sayTools(r, o, "Studio").body, /answer got lost, but it stands like this/);
  // It shows the change, but somebody there may have made it with ours still on its way.
  assert.equal(await shared(c, "notes", "kimi"), true);
  assert.equal(kind(await c.review(MACHINE, share("notes", "kimi", false))), "waiting");
  clock.step(MAY_ARRIVE_MS - 1);
  assert.equal(kind(await c.review(MACHINE, share("notes", "kimi", false))), "waiting");
  clock.step(1);
  assert.equal(kind(await c.review(MACHINE, share("notes", "kimi", false))), "ok");
  assert.equal(wrote().length, 1);
});

test("T13 a lost request stays unknown, and says when and what next", async () => {
  const { c, world, wrote, clock } = demo(), change = share("notes", "kimi", true), r = val(await c.review(MACHINE, change));
  world.lose("request");
  const o = await c.apply(r, NAMED("notes"));
  assert.ok(o.state === "unsure" && o.until !== null);
  const said = sayTools(r, o, "Studio").body;
  assert.match(said, /Nothing was sent again/);
  assert.ok(said.includes(sayLock(o.until)) && said.includes(clockTime(o.until)));
  assert.match(sayLock(o.until), /look again at any time[\s\S]*look once more: what it shows then is how it stays, and you can change it/);
  for (const p of [MACHINE, SHOP]) assert.equal(kind(await c.review(p, change)), "waiting", "from any place");
  assert.equal(became(await c.apply(r, NAMED("notes"))), "refused waiting");
  assert.equal(kind(await c.review(MACHINE, share("notes", "codex", true))), "ok", "another setting is free");
  assert.equal(kind(await c.look(MACHINE)), "ok", "looking is free");
  clock.step(MAY_ARRIVE_MS);
  assert.equal(kind(await c.review(MACHINE, change)), "ok");
  assert.equal(wrote().length, 1);
});

test("T14 one that is refused, or not read back, is said as that", async () => {
  const { c, desk, wrote } = demo(), inner = desk.handle.bind(desk);
  let fail: number | null = 500, after = false;
  desk.handle = (f, m, p, b) => {
    if (m === "POST" && fail) return { status: fail, body: { error: `could not write ${SECRET}` } };
    const got = inner(f, m, p, b);
    if (m === "POST" && after) desk.setLevel("run");
    return got;
  };
  const r = val(await c.review(MACHINE, share("notes", "kimi", true))), o = await c.apply(r, NAMED("notes"));
  assert.ok(o.state === "unsure" && o.until !== null, "a failure in there may have come after the write");
  assert.doesNotMatch(JSON.stringify([o, sayTools(r, o, "Studio")]), new RegExp(SECRET));
  fail = null; after = true;
  const s = val(await c.review(MACHINE, share("notes", "codex", true))), p = await c.apply(s, NAMED("notes"));
  assert.ok(p.state === "unsure" && p.until === null && p.problem && dropsView(p.problem), "it was done, and access went right after");
  assert.match(sayTools(s, p, "Studio").body, /took the change, but couldn't be read afterwards/);
  assert.equal(wrote().length, 2);
});

test("T15 a chat is checked first, and one that is gone or runs elsewhere is said to be", async () => {
  const { c, world } = demo();
  const v = val(await c.look(CHAT));
  assert.deepEqual(v.place, { level: "chat", chatId: IDS.shortChat, title: REF.title, project: "/notes", name: "notes" });
  const gone = await c.look({ level: "chat", chat: { ...REF, id: "0".repeat(32) } });
  assert.ok(!gone.ok && gone.problem.kind === "not_found", "not the desktop's rules under a chat's name");
  assert.match(sayToolsProblem(gone.problem, "Studio"), /That chat isn't there/);
  assert.equal(kind(await c.look({ level: "project", project: "/gone" })), "not_found");
  const n = world.traffic.length;
  assert.equal(kind(await c.look({ level: "chat", chat: { ...REF, elsewhere: true } })), "declined");
  assert.equal(world.traffic.length, n);
});

test("T16 two desktops of one name stay apart", async () => {
  const { at, wrote, tools } = demo({ twins: true }), a = at(IDS.studio), b = at(IDS.tower);
  const r: Review = val(await a.c.review(SHOP, rule("mask_secrets", true)));
  assert.equal(became(await b.c.apply(r, NAMED("notes"))), "refused invalid");
  assert.deepEqual(wrote(), []);
  assert.equal(became(await a.c.apply(r, NAMED("notes"))), "done");
  assert.deepEqual(wrote().map((w) => w.to), [IDS.studio]);
  assert.equal(tools.get(IDS.tower)!.rulePicks.get("project /shop")?.size ?? 0, 0);
});

test("T17 unpaired, another machine, or an older desktop", async () => {
  const { c, desk, world, wrote } = demo(), r = val(await c.review(MACHINE, share("notes", "kimi", true)));
  world.impostors.add(IDS.studio);
  const other = await c.apply(r, NAMED("notes"));
  assert.ok(other.state === "refused" && other.problem.kind === "wrong_machine" && dropsView(other.problem));
  world.impostors.clear();
  desk.lacks.add("mcp-share");
  assert.equal(kind(await c.look(MACHINE)), "unavailable");
  desk.lacks.clear();
  await world.pairing.forget({ nodeId: IDS.studio });
  const here = await c.look(MACHINE);
  assert.ok(!here.ok && here.problem.kind === "not_paired" && dropsView(here.problem), "unpaired on this phone");
  assert.equal(became(await c.apply(r, NAMED("notes"))), "refused not_paired");
  world.pairNow(IDS.studio, { network: "both", level: "admin", kind: "mine" });
  desk.removeDevice();
  const gone = await c.look(MACHINE);
  assert.ok(!gone.ok && dropsView(gone.problem));
  assert.equal(became(await c.apply(r, NAMED("notes"))), "refused refused");
  assert.deepEqual(wrote(), []);
});

test("T18 strange answers get no switch, and names can't dress up", async () => {
  const { c, there, desk } = demo(), inner = desk.handle.bind(desk);
  there.servers.push({ name: "e‮vil\nname", home: "claude" });
  desk.handle = (f, m, p, b) => {
    const got = inner(f, m, p, b);
    if (p.endsWith("mcp-share") && m === "GET") for (const s of (got.body as { servers: Record<string, any>[] }).servers) s.agents.codex = "later";
    if (p.endsWith("skill-share") && m === "GET") (got.body as { skills: unknown[] }).skills.push({ key: "project:x", name: "x", scope: "project", on: true });
    return got;
  };
  const v = val(await c.look(MACHINE));
  assert.equal(kind(await c.review(MACHINE, share("notes", "codex", true))), "declined");
  assert.ok(v.skills.every((s) => s.key.startsWith("user:")));
  assert.equal(askTools(val(await c.review(MACHINE, share("e‮vil\nname", "kimi", true))), "Studio").title, 'Share "e vil name" with Kimi?');
  assert.deepEqual(v.agents, [{ id: "claude", label: "Claude" }, { id: "kimi", label: "Kimi" }, { id: "codex", label: "Codex" }]);
});

test("T19 what ships never reaches for the mock, and the plugins page for a desktop", () => {
  const read = (dir: string) => readdirSync(new URL(`../../${dir}/`, import.meta.url)).map((f) => [f, readFileSync(new URL(`../../${dir}/${f}`, import.meta.url), "utf8")] as const);
  for (const [f, text] of [...read("shared/tools"), ...read("mobile/src/tools")]) assert.doesNotMatch(text, /from "[^"]*contract\//, f);
  for (const [f, text] of read("mobile/src/tools")) assert.doesNotMatch(text, f === "tools.ts" ? /\/node\/api|setInterval|AppState/ : /\/node\/api|\.request\(|setInterval|AppState/, f);
  // The one that holds the link only hands on what the client asks.
  assert.deepEqual(read("mobile/src/tools").find(([f]) => f === "tools.ts")![1].match(/\.request\([^)]*\)/g), [".request(r)"]);
  assert.doesNotMatch(read("mobile/src/tools").find(([f]) => f === "PluginsPage.tsx")![1], /\bclient[}:,=]|useEffect|ToolsClient/);
});
