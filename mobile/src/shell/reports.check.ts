/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/reports.check.ts
   #95's reports on #89's rows and #66's session, over the app's own link, as App.tsx joins them. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addReports, REPORTS_CHAT } from "../../../contract/chatReports/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { createReports, gateOf, shownOf, type Gate, type Shown } from "../../../shared/chatReports/index.ts";
import { createMystical, withholdReceived } from "../../../shared/node/index.ts";
import { pinWorktrees, type PlacedChat } from "../../../shared/projects/index.ts";
import { createSessions } from "../../../shared/sessions/index.ts";
import { quietLink, ruleless } from "../data/quiet.ts";

const S = IDS.studio, AT = { nodeId: S, chatId: REPORTS_CHAT };
const memory = () => { const had = new Map<string, string>(); return { async getItem(k: string) { return had.get(k) ?? null; }, async setItem(k: string, v: string) { had.set(k, v); }, async removeItem(k: string) { had.delete(k); }, async getAllKeys() { return [...had.keys()]; } }; };

async function setup(theirs = false) {
  const clock = manualClock(), world = createMockWorld(demoDesktops(), { clock, latencyMs: 0 }), storage = memory(), { grant, code } = DEMO_PAIRING.studio;
  world.desktop(S).openCode(grant, code, true);
  world.pairNow(S, grant);
  addProjects(world, demoProjects());
  addReports(world);
  if (theirs) world.desktop(S)["chats"].get(REPORTS_CHAT)!.chat.origin = "device-run:invented";
  const pins = pinWorktrees(withholdReceived(quietLink(world.link)), storage), link = ruleless(pins.link), app = createMystical({ link, pairing: world.pairing });
  const sessions = createSessions({ app, storage, clock: { now: clock.now, sleep: () => new Promise(() => {}) } }), s = await sessions.session(S, REPORTS_CHAT);
  await s.open();
  const reports = createReports({ link }), now = s.getSnapshot();
  const files = () => world.traffic.filter((r) => r.path.includes("chat-report")).map((r) => r.path);
  const rows = now.rows.flatMap((r) => (r.k === "event" && (r.row.kind === "report" || r.row.kind === "proposal") ? [r.row] : []));
  return { world, now, reports, rows, files };
}
const named = (rows: Awaited<ReturnType<typeof setup>>["rows"], title: RegExp): Shown => { const s = shownOf(rows.find((r) => title.test(r.title))!); assert.ok(s); return s; };

test("a report without a copy: nothing is asked by the rows, one yes reads the one named file, and only that", async () => {
  const k = await setup(), gate = gateOf({ access: k.now.access as "drive", level: k.now.desktop?.rights.level, chat: k.now.chat as PlacedChat })!;
  assert.equal(gate.file, true);
  k.reports.allow(AT, gate);
  const shown = named(k.rows, /No copy, and changed since/), c = k.reports.choice(AT, shown)!;
  assert.deepEqual([c.nodeId, c.project, c.checkout, c.path, k.files().length], [S, "/shop", "main", "docs/kiln.md", 0]);
  const got = await k.reports.read(c);
  assert.ok(got.ok, got.ok ? "" : got.why);
  assert.deepEqual(k.files(), ["/node/api/chat-report?project=%2Fshop&path=docs%2Fkiln.md"]);
  assert.deepEqual(await k.reports.read(c), { ok: false, why: "late" }, "a yes is good once");
  assert.equal(k.files().length, 1);
  const kept = named(k.rows, /^With its copy/);
  assert.ok(kept.kept?.text);
});

test("lowered to Work, or away, before the press: no file is asked for", async () => {
  const k = await setup(), gate = gateOf({ access: "drive", level: "admin", chat: k.now.chat as PlacedChat })!, shown = named(k.rows, /No copy, and changed since/);
  k.reports.allow(AT, gate);
  const old = k.reports.choice(AT, shown)!;
  k.reports.pause();
  assert.equal((await k.reports.read(old)).ok, false);
  k.world.desktop(S).setLevel("work");                 // the phone hasn't heard of it
  assert.deepEqual(await k.reports.read(k.reports.choice(AT, shown)!), { ok: false, why: "level" });
  assert.deepEqual(k.files(), []);
});

test("a teammate's run gives no row, and even a forged picture of it gets no file through the app's link", async () => {
  const k = await setup(true), mine = await setup();
  assert.deepEqual([k.now.access, k.rows.length], ["received", 0]);
  const forged: Gate = { file: true, project: "/shop", folder: (mine.now.chat as PlacedChat).cwd ?? null };
  k.reports.allow(AT, forged);
  const got = await k.reports.read(k.reports.choice(AT, named(mine.rows, /No copy, and changed since/))!);
  assert.equal(got.ok, false);
  assert.deepEqual(k.files(), []);
});
