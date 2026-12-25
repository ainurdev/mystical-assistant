/**
 * node --test contract/devServers/devServers.check.ts
 *
 * D01 reads the bridge's own source in this repository and fails when a reason the panel gives stops
 * being true. That is good news: read README.md, "What would change this". The rest is behaviour
 * over made-up data. Nothing is started and nothing is asked.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { canRetry, chatsByPlace, lastAsked, NOTHING, reasons, sayAsked, sayAskedShort, sayPlaceProblem, startHow, stopHow, take, type PlaceResult } from "../../shared/devServers/index.ts";
import { DESK, LOUD, MockDevServers, placeAt, PROJECT, ROOT, runRows, sampleChats, samplePlaces } from "./mock.ts";

const at = (path: string) => new URL(`../../${path}`, import.meta.url), src = (path: string) => readFileSync(at(path), "utf8");
const NOW = 1_766_653_600, bad = (kind: string, why?: string): PlaceResult => ({ ok: false, problem: { kind, message: `HTTP: ${kind}`, ...(why ? { why } : {}) } });
const good = (): PlaceResult => ({ ok: true, value: samplePlaces() });
const part = (text: string, from: string, to: string): string => { const a = text.indexOf(from); assert.ok(a >= 0, from); return text.slice(a, text.indexOf(to, a + from.length)); };

test("D01 the desktop still gives the reasons the panel gives", () => {
  const dev = src("bridge/devserver.py"), web = src("bridge/dashboard/server.py");
  const state = part(dev, "    def state(self)", "    def terminate");
  assert.match(state, /"cmd": self\.cmd/); assert.match(state, /"tail": self\.tail\(/);
  assert.match(part(web, 'if path == "/local/servers":', 'if path == "/local/sysinfo"'), /devserver\.list_servers\(\)/);
  const serve = part(web, "    def _server(self, chat, body):", "    def _preview_detect");
  assert.match(serve, /devserver\.stop\(cwd\)/); assert.match(serve, /"servers": devserver\.list_servers\(\)/);
  assert.match(part(web, "def _server_cwd(", "\ndef "), /or state\.project_dir\(chat\)/);
  const popen = part(dev, "subprocess.Popen(", "threading.Thread");
  assert.ok(!/\benv\s*=/.test(popen), "servers get an environment of their own now");
  assert.match(part(dev, "def stop(cwd", "\ndef "), /_servers\.pop\(cwd, None\)/);
  assert.match(part(src("bridge/gateway.py"), "def _run_project(", "\ndef "), /"cwd": s\.get\("work_cwd"\) or s\.get\("cwd"\) or ""/);
  assert.match(src("bridge/transcript_jsonl.py"), /^_SUMMARY_KEYS = \("command",/m);
  const drawer = src("bridge/dashboard/web/src/components/hud/TermDrawer.tsx");
  assert.match(drawer, /api\.server\("start", \{ cmd, project \}\)/); assert.match(drawer, /api\.server\("stop", \{ project \}\)/);
  assert.match(src("bridge/verify_mcp.py"), /"action": "stop" if args\.get\("action"\) == "stop" else "start",\s+"cwd": os\.getcwd\(\)/);
});

test("D02 the app's code holds no route, no address and nothing that sends or keeps", () => {
  for (const dir of ["shared/devServers/", "mobile/src/devServers/"]) for (const f of readdirSync(at(dir))) {
    const code = src(dir + f).replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm, "");
    assert.doesNotMatch(code, /node\/api|local\/|\/server|https?:|fetch\(|\.request\(|Linking|WebView|AsyncStorage|console\.|contract\//, f);
  }
});

test("D03 a Run call is told as a request, and its command never comes out", () => {
  const read = (text: string, state?: string) => lastAsked(runRows(text, state))!;
  assert.deepEqual([read("").what, read("action=start").what, read("action=stop").what, read(LOUD).what], ["start", "start", "stop", "unclear"]);
  assert.deepEqual(["running", "done", "failed", "unknown", "newer"].map((s) => read("", s).call), ["running", "ended", "failed", "unknown", "unknown"]);
  for (const s of ["running", "done", "failed", "unknown"]) for (const t of ["", "action=stop", LOUD]) {
    const a = read(t, s), said = `${JSON.stringify(a)} ${sayAsked(a, NOW)} ${sayAskedShort(a, NOW)}`;
    assert.ok(!/mock-dev-password|npm/.test(said)); assert.doesNotMatch(said, /is running|was started|was stopped/i);
  }
});

test("D04 the newest call counts, dated by its own turn", () => {
  const rows = [...runRows("", "done", "t1", NOW - 900), ...runRows("action=stop", "done", "t2", NOW - 60), { k: "prompt", turn: "t3", at: NOW }];
  assert.deepEqual(lastAsked(rows), { what: "stop", call: "ended", turnAt: NOW - 60 });
  assert.equal(lastAsked(rows.filter((r) => r.k !== "prompt"))!.turnAt, null);
  assert.equal(lastAsked([{ k: "work", turn: "t", steps: [{ name: "Run", text: "", state: "done" }, { name: "Bash", text: "npm run dev", state: "done" }] }]), null);
  assert.equal(lastAsked([]), null);
});

test("D05 silence keeps a dated list; a refusal or somebody else's answer keeps nothing", () => {
  const had = take(NOTHING, good(), NOW, DESK, PROJECT);
  assert.equal(had.read?.at, NOW); assert.equal(had.problem, null);
  for (const k of ["unreachable", "desktop"]) { const now = take(had, bad(k), NOW + 60, DESK, PROJECT); assert.equal(now.read?.at, NOW); assert.equal(now.problem?.kind, k); }
  for (const k of ["access", "refused", "not_paired", "wrong_machine", "not_found", "a newer word"]) assert.equal(take(had, bad(k), NOW + 60, DESK, PROJECT).read, null, k);
  const other = samplePlaces(); other.checkouts = [placeAt(ROOT, "main", { nodeId: "node-laptop" })];
  for (const got of [take(had, good(), NOW, "node-laptop", PROJECT), take(had, good(), NOW, DESK, "/api"), take(had, { ok: true, value: other }, NOW, DESK, PROJECT)]) assert.deepEqual([got.read, got.problem?.kind], [null, "mismatch"]);
  assert.deepEqual([canRetry({ kind: "unreachable", message: "" }), canRetry({ kind: "access", message: "" })], [true, false]);
  assert.match(sayPlaceProblem({ kind: "refused", why: "unpaired", message: "" }, "studio"), /removed this phone/);
});

test("D06 a chat is listed where it works, on its own desktop only", () => {
  const p = samplePlaces(), by = chatsByPlace(p, sampleChats()), ids = p.checkouts.map((c) => (by.get(c.path) ?? []).map((x) => `${x.machine} ${x.id}`));
  assert.deepEqual(ids, [[`${DESK} c3`], [`${DESK} c1`], [`${DESK} c2`], []]);       // the nested worktree isn't the main checkout's
  assert.equal(chatsByPlace(p, [{ machine: DESK, id: "x", title: "", cwd: `${ROOT}-old` }]).size, 0);
});

test("D07 the way at the desktop fits the checkout, and every missing action has a reason", () => {
  const [main, tree, , outside] = samplePlaces().checkouts;
  assert.match(startHow(main!, "studio"), /press RUN/); assert.match(startHow(tree!, "studio"), /not this worktree/);
  assert.match(stopHow(main!, "studio"), /acts on the main checkout only/); assert.match(stopHow(tree!, "studio"), /doesn't reach this worktree/);
  for (const p of [outside!, { ...main!, usable: false }]) { assert.doesNotMatch(startHow(p, "studio"), /press RUN/); assert.match(stopHow(p, "studio"), /^Don't use Mystical's stop/); }
  for (const p of samplePlaces().checkouts) assert.doesNotMatch(`${startHow(p, "studio")} ${stopHow(p, "studio")}`, /\b(agent|chat|has started|has stopped|is running)\b/i);
  assert.deepEqual(reasons("studio").map((r) => r.key), ["status", "start", "stop", "open"]);
});

test("D08 the mock keeps answers in the order they were asked", async () => {
  const m = new MockDevServers(), a = m.checkouts(PROJECT), b = m.checkouts(PROJECT);
  m.answer(good()); m.answer(bad("access"));
  assert.deepEqual([(await a).ok, (await b).ok, m.asked], [true, false, [PROJECT, PROJECT]]);
});
