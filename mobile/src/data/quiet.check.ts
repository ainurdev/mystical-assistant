import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import type { NodeLink } from "../../../shared/node/index.ts";
import { createMystical } from "../../../shared/node/index.ts";
import { createProfilesClient } from "../../../shared/profiles/index.ts";
import { createDemoWorld, IDS } from "../../../contract/mock/index.ts";
import { permit, withdraw } from "../../../shared/providers/guard.ts";
import { quietLink, ruleless } from "./quiet.ts";

test("nothing that answers with keys or sign-in links is ever asked", async () => {
  const asked: string[] = [], link: NodeLink = { request: async (r) => { asked.push(r.path); return { status: 200, body: {} }; }, bytes: async (r) => { asked.push(r.path); return { status: 413, body: null }; } };
  const q = quietLink(link);
  for (const path of ["/node/api/acp/agents", "/node/api/acp/agents?x=1", "/node/api/acp/agents/", "/node/api/accounts", "/node/api/accounts/2/usage", "/node/api/x/../accounts", "/node/api/acp%2Fagents", "/node/api//accounts", "/node/api/%", "/node/api/state", "/node/api/state?x", "/node/api/rivendell/devices", "/node/api/rivendell//devices?x=1", "/node/api/rivendell", "/node/api/rivendell/?x=1"]) {
    await assert.rejects(q.request({ nodeId: "a", method: "GET", path }), { code: "not_sent" }, path);
    await assert.rejects(q.bytes!({ nodeId: "a", path, maxBytes: 1 }), { code: "not_sent" }, path);
  }
  assert.deepEqual(asked, []);
  for (const path of ["/node/info", "/node/api/sessions/1?cursor=0", "/node/api/queue?s=accounts", "/node/api/stateful", "/node/api/rivendell/queue"]) await q.request({ nodeId: "a", method: "GET", path });
  await q.request({ nodeId: "a", method: "GET", path: "/node/api/git-level?project=%2Fshop" });
  assert.equal(asked.length, 6, "a Git level may be read");
  assert.equal(quietLink({ request: link.request }).bytes, undefined, "a link without files stays one");
});

test("under the logins one permitted change leaves, once, and nothing else, whoever asks and however it is written", async () => {
  const sent: unknown[] = [], link: NodeLink = { request: async (r) => { sent.push(r.body); return { status: 200, body: { ok: true } }; }, bytes: async () => { sent.push("bytes"); return { status: 413, body: null }; } }, q = quietLink(link), path = "/node/api/accounts";
  const off = () => ({ action: "disable", slot: 2 }) as Record<string, unknown>;
  const no = async (method: string, at: string, body: unknown, nodeId = "a") => {
    if (typeof body === "object" && body) permit("a", body);          // also with a permit it has to be exactly this
    await assert.rejects(q.request({ nodeId, method: method as "GET", path: at, body }), { code: "not_sent" }, `${method} ${at} ${JSON.stringify(body)}`);
    if (typeof body === "object" && body) withdraw(body);
  };
  for (const at of [path, `${path}?x=1`, `${path}/`]) await no("GET", at, undefined);
  for (const method of ["GET", "PUT", "PATCH", "DELETE", "post"]) await no(method, path, off());
  for (const at of [`${path}/`, `${path}?x=1`, `${path}#x`, "/node/api//accounts", "/node/api/%61ccounts", "/node/api/x/../accounts", "/node/api/./accounts", "/node/api/ACCOUNTS", `${path}/2`]) await no("POST", at, off());
  for (const body of [undefined, null, [], {}, "disable", { action: "disable" }, { slot: 2 }, { action: "disable", slot: 1 }, { action: "disable", slot: 0 }, { action: "disable", slot: -2 }, { action: "disable", slot: "2" }, { action: "disable", slot: 2.5 }, { action: "disable", slot: true }, { ...off(), order: [2, 1] }, { ...off(), auto_switch: false }, { ...off(), [Symbol("x")]: 1 }, Object.defineProperty(off(), "code", { value: "x", enumerable: false }),
    { action: "Disable", slot: 2 }, { action: "remove", slot: 2 }, { action: "add" }, { action: "login_begin", slot: 2 }, { action: "login_submit", slot: 2 }, { action: "login_cancel", slot: 2 }, { action: "auto_switch", slot: 2, on: true }, { action: "order", slots: [2] }]) await no("POST", path, body);
  await no("POST", path, off(), "b");                                 // permitted for another desktop
  await assert.rejects(q.request({ nodeId: "a", method: "POST", path, body: off() }), { code: "not_sent" }, "the right shape, and nobody permitted it");
  await assert.rejects(q.bytes!({ nodeId: "a", path, maxBytes: 1 }), { code: "not_sent" });
  assert.deepEqual(sent, [], "none of them reached the connection");
  const body = off();
  permit("a", body);
  await q.request({ nodeId: "a", method: "POST", path, body });
  await assert.rejects(q.request({ nodeId: "a", method: "POST", path, body }), { code: "not_sent" }, "used up");
  assert.equal(sent.length, 1);
  // Nobody but the client that asked a person twice gives a permit.
  const top = new URL("../../../", import.meta.url), users: string[] = [];
  for (const dir of ["shared", "mobile/src"]) for (const f of readdirSync(new URL(`${dir}/`, top), { recursive: true, encoding: "utf8" })) if (/\.tsx?$/.test(f) && !/\.check\.ts$/.test(f) && /\bpermit\(|import [^;]*\bpermit\b[^;]*from/.test(readFileSync(new URL(`${dir}/${f}`, top), "utf8"))) users.push(`${dir}/${f}`);
  assert.deepEqual(users.sort(), ["shared/providers/client.ts", "shared/providers/guard.ts"]);
});

test("neither answer about the logins brings on more than its list needs", async () => {
  const MARK = "INVENTED-MARKER", dirty = { sign_in: `https://sign-in.invalid/?code=${MARK}`, saved: `sk-${MARK}`, command: `run ${MARK}`, email: `${MARK}@example.invalid` };
  let status = 200;
  const row = { key: "claude:2", agent: "claude", ok: true, signin: false, label: `work@${MARK}.invalid`, status: "signed in", ...dirty };
  const q = quietLink({ request: async (r) => ({ status, body: r.method === "POST" ? { ok: true, error: MARK, ...dirty } : { reviewers: ["claude:2"], error: MARK, ...dirty, accounts: [row, { ...row, key: "claude:3", ok: false, status: `see ${MARK}` }, MARK] } }) });
  const ask = async () => { const body = { action: "enable", slot: 2 }; permit("a", body); return [await q.request({ nodeId: "a", method: "POST", path: "/node/api/accounts", body }), await q.request({ nodeId: "a", method: "GET", path: "/node/api/council/settings" })]; };
  for (status of [200, 400, 401, 403, 500]) assert.doesNotMatch(JSON.stringify(await ask()), /INVENTED-MARKER/, String(status));
  status = 200;
  assert.deepEqual((await ask()).map((r) => r.body), [{ ok: true }, { reviewers: ["claude:2"], accounts: [{ key: "claude:2", agent: "claude", label: "", hidden: true, ok: true, status: "signed in" }, { key: "claude:3", agent: "claude", label: "", hidden: true, ok: false, status: "" }, null] }]);
});

test("no write to a checkout leaves, but a worktree, a drafted message and asking the remote; the proposed ones only where they are pretended", async () => {
  const asked: string[] = [], link: NodeLink = { request: async (r) => { asked.push(r.path); return { status: 200, body: {} }; } };
  const go = (q: NodeLink, sub: string) => q.request({ nodeId: "a", method: "POST", path: `/node/api/${sub}`, body: {} });
  for (const q of [quietLink(link), quietLink(link, true)]) {
    for (const sub of ["git/commit", "git/push", "git/stage", "git/discard", "git/pull", "git/undo", "git/checkout", "git/made-up", "files/write", "files/delete", "github/pr", "git/fetch/../push", "git%2Fpush", "git//push", "GIT/push", "x/../git/push", "git/fetch/", "git", "git-level", "git-level/", "GIT-LEVEL", "git%2Dlevel", "x/../git-level"]) await assert.rejects(go(q, sub), { code: "not_sent" }, sub);
    for (const sub of ["git/fetch", "git/commit-message", "git/worktree", "git/worktree/remove", "run"]) await go(q, sub);
  }
  for (const sub of ["git/checked", "files/save"]) { await assert.rejects(go(quietLink(link), sub), { code: "not_sent" }); await go(quietLink(link, true), sub); }
  const made = readFileSync(new URL("../parts.ts", import.meta.url), "utf8");
  assert.doesNotMatch(made.slice(made.indexOf("export const production")), /unreleased/);
});

test("no yes, no start and no change of a task leaves for Rivendell, and nothing for its team", async () => {
  const asked: string[] = [], q = quietLink({ request: async (r) => { asked.push(r.path); return { status: 200, body: {} }; } }, true);
  const post = (sub: string) => q.request({ nodeId: "a", method: "POST", path: `/node/api/${sub}`, body: {} });
  for (const sub of ["rivendell", "rivendell/queue", "rivendell/implement", "rivendell/taskstate", "rivendell/work", "rivendell/again", "rivendell/team", "rivendell/team/send", "rivendell/team/open", "rivendell//team/send", "Rivendell/Team%2Fsend", "rivendell//queue", "rivendell%2Fqueue", "Rivendell/Queue/", "x/../rivendell/queue"]) await assert.rejects(post(sub), { code: "not_sent" }, sub);
  assert.deepEqual(asked, []);
  await q.request({ nodeId: "a", method: "GET", path: "/node/api/rivendell/team" }); assert.equal(asked.length, 1, "what was sent may be looked at");
});

test("the bell is marked read only by the numbers of a list, whoever asks", async () => {
  const sent: unknown[] = [], q = quietLink({ request: async (r) => { sent.push(r.body); return { status: 200, body: {} }; } }), post = (body: unknown, path = "/node/api/notices") => q.request({ nodeId: "a", method: "POST", path, body });
  for (const body of [{ op: "read", all: true }, { op: "read", ids: [1], all: true }, { op: "read", ids: [1], all: false }, { op: "read" }, { op: "read", ids: [] }, { op: "read", ids: ["1"] }, { op: "read", ids: [1, null] }, { op: "read", ids: "1" }]) for (const path of ["/node/api/notices", "/node/api//notices", "/node/api/x/../notices?x=1", "/node/api/notice%73"]) await assert.rejects(post(body, path), { code: "not_sent" }, JSON.stringify(body));
  assert.deepEqual(sent, []);
  const fine = [{ op: "read", ids: [4, 3] }, { op: "prefs", patch: { quiet: { on: true } } }];
  for (const body of fine) await post(body);
  assert.deepEqual(sent, fine);
});

test("the app gives nobody the bare connection", () => {
  const app = readFileSync(new URL("../shell/App.tsx", import.meta.url), "utf8");
  assert.equal(app.match(/node\.link/g)!.filter(Boolean).length, 2, "once in a comment, once inside quietLink");
  assert.match(app, /quiet = quietLink\(checks\.watch\(node\.link\), !!unreleased\), gate = feedbackGate\(quiet\), placed = withholdReceived\(gate\.link\), pins = pinWorktrees\(placed, storage\), marks = createAppearanceBook\(pins\.link\), marksEditor = createAppearanceEditor\(marks\), link = ruleless\(marks\.link\)/);
  assert.match(app, /createTeamShares\(\{ link: sharesLink\(quiet, link\) \}\)/);
  assert.equal(app.match(/\bquiet\b(?!")/g)!.length, 4, "made, gated for everything, the team shares' own narrow reads (data/shares.ts), and voice input's own few requests (data/voice.ts)");
  assert.match(app, /link: voiceLink\(quiet\)/);
  assert.deepEqual(app.match(/\bplaced\b(?!\.\w|=\{)/g)!.length, 2, "made, and given to the pins: nobody else reads through it");
  // Beside the lists it knows and forgetting them, these five and in these places alone: each only looks at or changes what is in memory (shared/sessions/received.check.ts).
  assert.deepEqual(app.match(/\bplaced\.\w+/g)!.filter((s) => s !== "placed.rows" && s !== "placed.forget").sort(), ["placed.continued", "placed.hitName", "placed.row", "placed.row", "placed.unname"]);
  // A Butler's board: rows of its own desktop, and none while this phone may not see everything there.
  assert.match(app, /<ButlerTab [^\n]*rowOf=\{\(id\) => \(full\(at\.ref\.machine\) \? placed\.row\(at\.ref\.machine, id\) as Chat \| null : null\)\}/);
  assert.match(app, /lists: placed\.rows, hitName: placed\.hitName, seen: /);
  assert.match(app, /if \(may !== "work"\) placed\.unname\(id\);/); assert.match(app, /rowOf: \(n, c\) => placed\.row\(n, c\) as Chat \| null \}\)/); assert.match(app, /placed\.continued\(id, \(shares\.room\(id\)\?\.list\?\.value\.inbox \?\? \[\]\)\.flatMap\(\(r\) => \(r\.own && r\.facts\.thread \? \[\{ chat: r\.own, thread: r\.facts\.thread \}\] : \[\]\)\)\);/);
  const src = new URL("../", import.meta.url);
  for (const f of readdirSync(src, { recursive: true, encoding: "utf8" })) if (/\.tsx?$/.test(f) && !/\.check\.ts$|quiet\.ts$/.test(f)) assert.doesNotMatch(readFileSync(new URL(f, src), "utf8"), /acp\/agents|api\/accounts|api\/state\b|["'`]accounts["'`/?]/, f);
});

test("a desktop's deny rules reach no list, no chat and no profile, but the page that reviews one", async () => {
  const MARK = "Bash(deploy --key INVENTED-MARKER)", world = createDemoWorld({ latencyMs: 0, paired: ["studio"] }), sent: string[] = [];
  const dirty: NodeLink = { async request(r) {
    const got = await world.link.request(r), b = JSON.parse(JSON.stringify(got.body)) as any;
    if (b && typeof b === "object") {
      for (const c of [...(b.sessions ?? []), ...(b.session ? [b.session] : [])]) c.disabled_tools = [MARK];
      for (const p of b.profiles ?? []) p.tools = [MARK];
    }
    if (JSON.stringify(b).includes(MARK)) sent.push(r.path);
    return { ...got, body: b };
  } };
  const app = createMystical({ link: ruleless(dirty), pairing: world.pairing }).desktop(IDS.studio), whole = createMystical({ link: dirty, pairing: world.pairing }).desktop(IDS.studio);
  await app.connect();
  const chat = await app.chats().then((r) => (r.ok ? r.value.sessions.find((c) => c.id === IDS.shortChat)! : assert.fail()));
  const seen = [chat, await app.chats(), await app.chat(IDS.shortChat, { tail: 1 }), await app.createChat({ project: "/shop" }), await app.controls.history(), await app.controls.profiles(), await app.controls.chooseProfile(chat, null, { confirmed: true }), await app.controls.settings(IDS.shortChat)];
  assert.ok(sent.length >= 6, "the desktop did send them");
  assert.doesNotMatch(JSON.stringify(seen), /INVENTED-MARKER/);
  assert.match(JSON.stringify(await createProfilesClient(dirty, whole).list()), /INVENTED-MARKER/, "its review says what stays");
  const src = readFileSync(new URL("../shell/App.tsx", import.meta.url), "utf8");
  assert.equal(src.match(/pins\.link/g)!.length, 5, "the projects' marks under ruleless, whole, the review's own client, copying, which has to know that a chat has limits, and the agents' review, which names the tools");
  assert.match(src, /createTeamClient\(\{ link: pins\.link, /);
  assert.match(src, /createCopyMove\(\{ app, link: pins\.link, pins,/);
});
