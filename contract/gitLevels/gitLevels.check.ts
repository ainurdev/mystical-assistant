/**
 * node --test contract/gitLevels/gitLevels.check.ts
 *
 * answers.json is the independent side: real_answers.py got it from the real handlers. The rest is behaviour on the mock,
 * through the app's own registry, by an id each (L01…) for the report.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createGitLevels } from "../../mobile/src/gitLevels/gitLevels.ts";
import { exactDesktop, gapWords, GIT_LEVEL_ROUTES, GIT_LEVELS, NOT_A_LOCK, problemWords, triesAgain, WHY, type GitKnown, type GitLevelResult, type GitTarget } from "../../shared/gitLevels/index.ts";
import type { LinkRequest, NodeLink } from "../../shared/node/index.ts";
import { createDemoWorld, IDS, manualClock } from "../mock/index.ts";
import { addGitLevels, demoGitLevels, GIT_CHATS } from "./mock.ts";

interface Said { name: string; level: string; method: "GET" | "POST"; path: string; sent?: unknown; status: number; body: Record<string, any> }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };
const PHONE = "f0".repeat(16), REAL = "a".repeat(32), CHAT: GitTarget = { scope: "chat", chatId: IDS.shortChat }, NOTES: GitTarget = { scope: "project", key: "/notes" }, SHOP: GitTarget = { scope: "project", key: "/shop" };

const val = <T>(r: GitLevelResult<T>): T => { assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.problem)); return r.value; };
const kind = (r: GitLevelResult<unknown>) => (r.ok ? "ok" : r.problem.kind);
const known = (r: GitLevelResult<{ state: string }>): GitKnown => { const s = val(r); assert.equal(s.state, "known"); return s as GitKnown; };

function demo(paired = ["studio", "laptop"] as ("studio" | "laptop" | "attic" | "tower")[]) {
  const world = createDemoWorld({ clock: manualClock(), latencyMs: 0, paired }), all = addGitLevels(world);
  /** Runs once, right before a matching request leaves. */
  let hook: { match: (r: LinkRequest) => boolean; run: () => void } | null = null;
  const link: NodeLink = { async request(r) { const h = hook; if (h?.match(r)) { hook = null; h.run(); } return world.link.request(r); } };
  const levels = createGitLevels({ link, deviceId: async () => PHONE });
  return { world, levels, on: (match: (r: LinkRequest) => boolean, run: () => void) => { hook = { match, run }; }, studio: levels.at(IDS.studio), there: all.get(IDS.studio)!, all, desk: world.desktop(IDS.studio),
    sent: () => world.traffic.filter((r) => r.method !== "GET").length };
}
type Demo = ReturnType<typeof demo>;

test("L01 the client reads what the real desktop answers", async () => {
  /** The recorded desktop: a chat's row, and its level. */
  const real = (row: string, level: string) => {
    const asked: string[] = [];
    const link: NodeLink = { async request(r) {
      asked.push(`${r.method} ${r.path}`);
      if (r.path === "/node/info") return { status: 200, body: { id: REAL, name: "Real", level: "admin" } };
      return r.path.endsWith("/projects") ? said("the projects") : r.path.includes("session/brief") ? said(row) : said(level);
    } };
    return { c: createGitLevels({ link, deviceId: async () => PHONE }).at(REAL), asked };
  };
  const chat: GitTarget = { scope: "chat", chatId: said("a chat").body.session.id as string };
  for (const [level, now, from] of [["nothing picked", "ask", "default"], ["the desktop's", "off", "machine"], ["its project's", "commit", "project"], ["the chat's own", "push", "chat"]] as const) {
    const r = real("a chat", level), s = known(await r.c.see(chat));
    assert.deepEqual([s.now, s.project, s.agent, s.locked], [{ level: now, from }, "/shop", "claude", WHY.chat], level);
    // Exactly the reads this file may do, and in the recorded words.
    for (const a of r.asked) assert.ok(a === "GET /node/info" || answers.some((x) => `${x.method} ${x.path}` === a), a);
  }
  assert.deepEqual(known(await real("a chat", "a project without one").c.see({ scope: "project", key: "/kiln" })).picks, { chat: null, project: null, machine: "off", usual: "ask" });
  for (const [row, text] of [["a copy", WHY.copy], ["a teammate's chat", WHY.teammate], ["a hosted run", WHY.teammate]] as const) {
    const r = real(row, "nothing picked"), s = val(await r.c.see({ scope: "chat", chatId: said(row).body.session.id }));
    assert.ok(s.state === "unknown" && s.why === text, row);
    assert.ok(!r.asked.some((a) => a.includes("git-level")), `${row}: a level that means nothing isn't asked for`);
    assert.ok(row === "a copy" || s.name !== said(row).body.session.title, "a teammate's words aren't shown");
  }
  for (const [row, locked] of [["a Butler", WHY.butler], ["another device's chat", WHY.device], ["this phone's chat", WHY.chat], ["a chat that runs elsewhere", WHY.elsewhere], ["a Butler's task", WHY.task], ["a former Butler", WHY.chat]] as const) {
    const s = known(await real(row, "nothing picked").c.see({ scope: "chat", chatId: said(row).body.session.id }));
    assert.deepEqual([s.locked, s.elsewhere, s.task], [locked, row === "a chat that runs elsewhere", row === "a Butler's task"], row);
  }
  for (const r of GIT_LEVEL_ROUTES) for (const a of answers.filter((x) => x.method === r.method && x.path.replace(/\?.*/, "") === `/node/api/${r.path}`)) if (a.status === 200) assert.ok(["run", "work", "admin"].indexOf(a.level) >= ["run", "work", "admin"].indexOf(r.level), a.name);
});

test("L02 the mock answers as the real desktop does, its writes too", async () => {
  const d = demo(), ask = async (method: "GET" | "POST", path: string, body?: unknown) => d.world.link.request({ nodeId: IDS.studio, method, path: `/node/api/${path}`, ...(body ? { body } : {}) });
  const like = (got: { status: number; body: unknown }, name: string) => { const a = said(name); assert.equal(got.status, a.status, name); assert.deepEqual(Object.keys(got.body as object).sort(), Object.keys(a.body).sort(), name); };
  const c = IDS.shortChat, body = (scope: string, key: string, level: string | null) => ({ scope, key, level, ...(scope === "chat" ? { session: key } : { project: key }) });
  like(await ask("GET", `git-level?session=${c}`), "nothing picked");
  like(await ask("GET", "git-level?project=%2Fnotes"), "a project");
  like(await ask("POST", "git-level", body("chat", c, "push")), "set for a chat");
  like(await ask("POST", "git-level", body("chat", c, "merge")), "no such level");
  like(await ask("POST", "git-level", body("chat", "nochat", "push")), "a chat that isn't there");
  like(await ask("GET", "session/brief?session=nochat"), "no chat");
  const row = (await ask("GET", `session/brief?session=${c}`)).body as Record<string, any>;
  for (const k of Object.keys(said("a chat").body.session)) assert.ok(k in row.session, `the row has no "${k}"`);
  d.desk.setLevel("work");
  like(await ask("GET", `git-level?session=${c}`), "read at work");
  like(await ask("POST", "git-level", body("chat", c, "push")), "another chat at work");
  like(await ask("POST", "git-level", body("project", "/shop", "push")), "a project at work");
});

test("L03 what is set, what holds and what would hold without it", async () => {
  const d = demo(), now = async (t: GitTarget) => { const s = known(await d.studio.see(t)); return [s.now.level, s.now.from]; };
  assert.deepEqual(await now(CHAT), ["ask", "default"]);
  d.there.machine = "off";
  assert.deepEqual([await now(CHAT), await now(NOTES)], [["off", "machine"], ["off", "machine"]]);
  d.there.projects.set("/notes", "push");
  assert.deepEqual([await now(CHAT), await now(NOTES)], [["push", "project"], ["push", "project"]]);
  d.there.chats.set(IDS.shortChat, "commit");
  const s = known(await d.studio.see(CHAT));
  assert.deepEqual([s.now, s.picks], [{ level: "commit", from: "chat" }, { chat: "commit", project: "push", machine: "off", usual: "ask" }]);
  assert.deepEqual(await now(NOTES), ["push", "project"], "a chat's own doesn't show as its project's");
});

test("L04 no target can be changed, and no handler, old or forged, gets anything sent", async () => {
  const world = createDemoWorld({ clock: manualClock(), latencyMs: 0 }), there = demoGitLevels(world).get(IDS.studio)!, c = createGitLevels({ link: world.link, deviceId: async () => PHONE }).at(IDS.studio);
  // An ordinary chat, a former Butler with a task, a Butler, a task, one elsewhere, another agent's, projects with and without a level.
  there.tasks.set(IDS.longChat, [IDS.editorChat]); there.chats.set(IDS.editorChat, "off"); there.chats.set(IDS.shortChat, "off");
  const targets: GitTarget[] = [CHAT, NOTES, SHOP, ...[IDS.longChat, IDS.editorChat, IDS.mirrorChat, ...Object.values(GIT_CHATS)].map((chatId): GitTarget => ({ scope: "chat", chatId }))];
  const before = [[...there.chats], [...there.projects], there.machine];
  for (const t of targets) {
    const got = val(await c.see(t)), asked = world.traffic.length;
    assert.ok(got.state === "unknown" || got.locked.startsWith("This phone can't change it. "), JSON.stringify(t));
    for (const to of [...GIT_LEVELS, null]) assert.deepEqual(await c.review(t, to), { ok: false, problem: { kind: "held", message: WHY.never } });
    // What the page of 995ee14e held: a frozen review, with a yes and the second yes.
    for (const to of [...GIT_LEVELS, null]) {
      const old = Object.freeze({ seen: { ...got, locked: null }, to, own: null, after: { level: to ?? "ask", from: t.scope }, looser: true, freer: true });
      assert.deepEqual(await c.confirm(old, { confirmed: true, freer: true }), { ok: false, problem: { kind: "held", message: WHY.never } });
    }
    assert.equal(world.traffic.length, asked, "not even a question");
  }
  assert.ok(world.traffic.every((r) => r.method === "GET"));
  assert.deepEqual([[...there.chats], [...there.projects], there.machine], before);
  // This file can't name another method, and nothing else in the three folders that ships asks the link.
  const file = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
  assert.deepEqual([...file("shared/gitLevels/client.ts").matchAll(/\.request\(.*/g)].map((m) => m[0]), ['.request({ nodeId, method: "GET", path });']);
  for (const p of ["shared/gitLevels/wire.ts", "shared/gitLevels/words.ts", "mobile/src/gitLevels/gitLevels.ts", "mobile/src/gitLevels/GitLevelPage.tsx", "mobile/src/gitLevels/parts.tsx"]) assert.doesNotMatch(file(p), /\.request\(|"POST"|fetch\(/, p);
});

test("L05 the controls: what a write would have done on the real desktop, and where", () => {
  const chats = (name: string) => said(name).body.chat;
  // Read as an ordinary chat, then written: 200, with nothing in the answer about the task whose level went (real_answers.py asserts that).
  for (const [read, write] of [["ordinary at the last read", "set a moment later"], ["ordinary at the last read, to take away", "taken away a moment later"]] as const) {
    assert.equal(said(read).body.session.butler, false);
    assert.deepEqual([said(write).status, Object.keys(said(write).body).sort()], [200, Object.keys(said("set for a chat").body).sort()], "a phone can't tell the two apart, not even afterwards");
    assert.equal(chats(write), (said(write).sent as { level: string | null }).level);
  }
  assert.equal(said("set for a helper").status, 200);
  // A project's own write is one scope on that desktop; said so on the page, with what travels.
  assert.match(WHY.project, /one with a level of its own keeps it\. But a chat whose turns run on another machine takes the level there/);
});

test("L06 a chat that changes while the page is open shows as what it is at the next look", async () => {
  const d = demo(), locked = async () => known(await d.studio.see(CHAT)).locked;
  assert.equal(await locked(), WHY.chat);
  d.there.extra.set(IDS.shortChat, { butler: true });
  assert.equal(await locked(), WHY.butler);
  d.there.extra.set(IDS.shortChat, { node: "9".repeat(32) });
  assert.equal(await locked(), WHY.elsewhere);
  d.there.extra.set(IDS.shortChat, { butler: undefined });
  assert.equal(val(await d.studio.see(CHAT)).state, "unknown", "a role nobody can read");
  // It moves to another project between the two reads.
  const e = demo();
  e.on((r) => r.path.includes("git-level"), () => { e.desk["chats"].get(IDS.shortChat)!.chat.project = "/shop"; });
  assert.equal(kind(await e.studio.see(CHAT)), "changed");
});

test("L07 whoever answers, and however: no level is guessed", async () => {
  const faults: [string, (d: Demo) => void, string][] = [["another machine", (d) => d.world.impostors.add(IDS.studio), "wrong_machine"], ["offline", (d) => d.world.down.add("lan"), "unreachable"], ["removed there", (d) => { d.desk.device = null; }, "refused"],
    ["less access", (d) => d.desk.setLevel("work"), "access"], ["the pairing ended", (d) => d.levels.clear(IDS.studio), "not_paired"], ["the chat is gone", (d) => d.desk["chats"].delete(IDS.shortChat), "not_found"], ["an older desktop", (d) => d.desk.lacks.add("git-level"), "unavailable"]];
  for (const [name, change, want] of faults) for (const during of [false, true]) {
    if (during && want !== "not_paired" && want !== "unavailable") continue;
    const d = demo();
    if (during) d.on((r) => r.path.includes("session/brief"), () => change(d)); else change(d);
    const got = await d.studio.see(CHAT);
    assert.equal(kind(got), want, name);
    assert.ok(got.ok || problemWords(got.problem, "Studio").length > 10);
  }
  assert.deepEqual([triesAgain({ kind: "unreachable", message: "" }), triesAgain({ kind: "held", message: "" })], [true, false]);
  const d = demo();
  for (const over of [{ level: "push" }, { levels: ["off", "ask", "push"] }, { levels: ["off", "ask", "commit", "push", "all"] }, { source: "team" }, { machine: "sometimes" }, { default: null }, { chat: undefined }]) {
    d.there.over = over;
    assert.equal(kind(await d.studio.see(CHAT)), "desktop", JSON.stringify(over));
  }
  d.there.over = null;
  d.there.extra.set(IDS.shortChat, { id: IDS.longChat });
  assert.equal(kind(await d.studio.see(CHAT)), "desktop");
});

test("L08 the same ids on two desktops stay apart", async () => {
  const d = demo(["studio", "tower"]), tower = d.levels.at(IDS.tower), other = d.all.get(IDS.tower)!;
  other.add(IDS.shortChat, "The same id", { project: "/notes" }); other.desktop.spec.projects.push("/notes");
  other.projects.set("/notes", "push");
  const [a, b] = [known(await d.studio.see(CHAT)), known(await tower.see(CHAT))];
  assert.deepEqual([a.now.level, b.now.level, a.nodeId, b.nodeId], ["ask", "push", IDS.studio, IDS.tower]);
  assert.match(exactDesktop(a), new RegExp(`Studio \\(${IDS.studio.slice(0, 6)}\\)`));
  assert.equal(d.levels.at(IDS.studio), d.studio);
  d.levels.clear(IDS.tower);
  assert.deepEqual([kind(await tower.see(CHAT)), kind(await d.studio.see(CHAT))], ["not_paired", "ok"]);
});

test("L09 below full access nothing is read or guessed", async () => {
  const d = demo(["laptop", "attic"]);
  d.all.get(IDS.laptop)!.add("ab".padEnd(32, "0"), "Started here", { origin: `node:${PHONE}` });
  for (const [node, t] of [[IDS.laptop, { scope: "chat", chatId: "ab".padEnd(32, "0") }], [IDS.laptop, SHOP], [IDS.attic, { scope: "project", key: "/backups" }]] as [string, GitTarget][]) {
    const got = await d.levels.at(node).see(t);
    assert.equal(kind(got), "access");
    assert.match(got.ok ? "" : problemWords(got.problem, "Laptop"), /^Unknown\. .*on the desktop/);
  }
  assert.deepEqual([...new Set(d.world.traffic.map((r) => `${r.method} ${r.path}`))], ["GET /node/info"]);
});

test("L10 whose level it is, and what a level can't do, is said", async () => {
  const world = createDemoWorld({ clock: manualClock(), latencyMs: 0 }), there = demoGitLevels(world).get(IDS.studio)!, c = createGitLevels({ link: world.link, deviceId: async () => PHONE }).at(IDS.studio);
  const at = (chatId: string): GitTarget => ({ scope: "chat", chatId }), newer = "ee".padEnd(32, "1");
  there.add(newer, "A newer desktop's", { origin: "orbit:9" }); there.extra.set(newer, { origin: "orbit:9" });
  const s = val(await c.see(at(newer)));
  assert.ok(s.state === "unknown" && s.why === WHY.unplaced && s.name !== "A newer desktop's");
  assert.equal(val(await c.see({ scope: "project", key: `@${"9".repeat(32)}/shop` })).state, "unknown");
  assert.equal(kind(await c.see({ scope: "project", key: "/nowhere" })), "not_found");
  for (const agent of ["kimi", "gemini", "somebody", null]) for (const [level, text] of [["off", /Git's own hooks only.*also on Never/], ["ask", /isn't checked before each command/], ["commit", /isn't checked before each command/]] as const) {
    there.extra.set(GIT_CHATS.kimi, { agent }); there.chats.set(GIT_CHATS.kimi, level);
    const k = known(await c.see(at(GIT_CHATS.kimi)));
    assert.match(gapWords(k, k.now.level) ?? "", text, `${agent} ${level}`);
  }
  for (const agent of ["claude", "codex"]) { there.extra.set(GIT_CHATS.kimi, { agent }); const k = known(await c.see(at(GIT_CHATS.kimi))); assert.equal(gapWords(k, "ask"), null); }
  assert.match(gapWords(known(await c.see(NOTES)), "off") ?? "", /Git's own hooks only/);
  assert.match(NOT_A_LOCK[0], /a command that skips those gets through/);
  // Longer than an id, or odd: it never gets near a path.
  for (const id of ["", "a/b", "x".repeat(65), "a%2Fb"]) assert.equal(kind(await c.see(at(id))), "invalid");
});
