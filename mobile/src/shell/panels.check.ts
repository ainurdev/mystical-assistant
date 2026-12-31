/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/panels.check.ts
   Terminals, dev servers, computer use, load and the app's own check over the app's one guarded link, put together as
   App.tsx does: what each may ask, and that what it held goes with this phone's way in, whoever heard of it. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { addComputers } from "../../../contract/computerStatus/mock.ts";
import { addLoads } from "../../../contract/desktopLoad/mock.ts";
import { LOUD } from "../../../contract/devServers/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { addTerminals } from "../../../contract/terminals/mock.ts";
import { createComputerLooks } from "../../../shared/computerStatus/index.ts";
import { createDesktopLoads } from "../../../shared/desktopLoad/index.ts";
import type { Contact } from "../../../shared/deviceRuns/index.ts";
import { lastAsked, sayAsked } from "../../../shared/devServers/index.ts";
import { createMystical, withholdReceived, type Chat, type LinkRequest } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { foldTurn } from "../../../shared/sessions/fold.ts";
import { createAttached, createTerminalsClient, sendProtected, whoAsks } from "../../../shared/terminals/index.ts";
import { createAppChecks } from "../appChecks/book.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { chatsAt, computerTarget, shutOut, terminalFolder, workplace } from "./work.ts";

const S = IDS.studio, L = IDS.laptop, WT = "/home/you/work/.worktrees/shop/wt-checkout", YES = { confirmed: true } as const, SIZE = { cols: 40, rows: 12 };
const breathe = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
const ok = <T,>(r: { ok: true; value: T } | { ok: false; problem: { kind: string; message: string } }): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };

function setup() {
  const clock = manualClock(), world = createMockWorld(demoDesktops(), { clock, latencyMs: 0 });
  for (const n of ["studio", "laptop"] as const) world.pairNow(IDS[n], DEMO_PAIRING[n].grant);
  const projects = addProjects(world, demoProjects()), terms = addTerminals(world), computers = addComputers(world), load = addLoads(world);
  const had = new Map<string, string>(), storage = { getItem: async (k: string) => had.get(k) ?? null, setItem: async (k: string, v: string) => void had.set(k, v), removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
  /** Requests held back until `go`. */
  let hold: RegExp | null = null, go = () => {};
  const slow = { ...world.link, async request(r: LinkRequest) { const got = await world.link.request(r); if (hold?.test(r.path)) await new Promise<void>((x) => { go = x; }); return got; } };
  const checks = createAppChecks(clock.now), link = ruleless(pinWorktrees(withholdReceived(quietLink(checks.watch(slow))), storage).link), app = createMystical({ link, pairing: world.pairing });
  const loads = createDesktopLoads(link, clock.now), looks = createComputerLooks(link, clock.now);
  // As in App.tsx.
  checks.subscribe(() => { const id = loads.get().nodeId; if (id !== null && shutOut(checks.get()[id]?.link?.value) && (loads.get().last || loads.get().asking)) loads.forget(id); });
  const paths = () => world.traffic.map((r) => `${r.method} ${r.path.replace("/node/api/", "").split("?")[0]}`);
  return { world, clock, projects, terms, computers, load, checks, link, app, loads, looks, paths, had, hold(x: RegExp | null) { hold = x; }, go: () => go(), T: (id: string) => createTerminalsClient(link, id, terms.streams) };
}

test("the app is put together as this file puts it together", () => {
  const src = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  assert.match(src, /checks\.subscribe\(\(\) => \{ const id = loads\.get\(\)\.nodeId; if \(id !== null && shutOut\(checks\.get\(\)\[id\]\?\.link\?\.value\) && \(loads\.get\(\)\.last \|\| loads\.get\(\)\.asking\)\) loads\.forget\(id\); \}\);/);
  for (const x of ["checks.clear(id)", "computers.forget(id)", "loads.forget(id)", "terminals.delete(x)"]) assert.ok(src.includes(x), x);
  assert.equal(src.match(/checks\.cut\(\);\s+(?:void |await )node\.disconnect/g)?.length, 2, "its own cuts are no news of a desktop");
  assert.equal(src.match(/node\.disconnect/g)?.length, 2, "and there are no others");
  assert.match(src, /if \(voice\) voice\.whenIdle\(go\); else go\(\);/, "off the screen only a recording keeps the connection, until it is over");
  assert.match(src, /if \(state === "background"\) hangUp\(\);/);
  assert.match(src, /void sessions\.suspend\(\); notices\.rest\(\); hangUp\(\);/, "nor are they while the app itself can't be drawn");
  assert.match(src, /createTerminalsClient\(link, id, streams\)/);
});

test("a terminal starts in the chat's own folder over the guarded link, and nowhere when that isn't known", async () => {
  const k = setup(), row = (await k.app.desktop(S).chats().then(ok)).sessions.find((c) => c.id === IDS.longChat)!;
  assert.equal(terminalFolder(row, row), WT);
  assert.equal(terminalFolder({ ...row, work_cwd: "/home/you/work/shop" } as Chat, row), WT, "not where its agent went on");
  for (const more of [{ missing: true }, { mirror: { node: "x" } }]) assert.equal(terminalFolder(row, { ...row, ...more } as Chat), null);
  assert.equal(terminalFolder(null, row), null);
  const t = k.T(S), at = ok(await t.target("/shop", WT)), before = k.paths().length;
  const made = ok(await t.create(at, SIZE, YES));
  assert.deepEqual([made.cwd, made.doubt], [WT, null]);
  assert.deepEqual(k.paths().slice(before).filter((p) => p.startsWith("POST")), ["POST terminals"]);
  assert.deepEqual(k.terms.opens, [], "opening one looks into none");
});

test("one id on two desktops: a stream, an end and a protected line stay with their own", async () => {
  const k = setup(), a = ok(await k.T(S).create({ k: "home", nodeId: S }, SIZE, YES)), b = ok(await k.T(L).create({ k: "home", nodeId: L }, SIZE, YES));
  assert.equal(a.id, b.id);
  const to = createAttached(k.terms.streams, { nodeId: S, id: a.id, ...SIZE });
  to.attach(); await breathe();
  assert.equal(to.get().phase.k, "live");
  assert.ok(to.line("ask"));
  assert.equal((await whoAsks(k.T(L), to)).ok, false);
  const seen = ok(await whoAsks(k.T(S), to))!;
  assert.equal((await sendProtected(k.T(S), to, "made up", { ...seen, nodeId: L }, () => true)).k, "left");
  assert.equal((await sendProtected(k.T(S), to, "made up", seen, () => false)).k, "left", "the field was left");
  assert.equal((await sendProtected(k.T(S), to, "made up", seen, () => true)).k, "sent");
  assert.deepEqual([k.terms.terminals.get(S)!.all.get(a.id)!.keys, k.terms.terminals.get(L)!.all.get(b.id)!.keys], [["ask\r", "made up\r"], []]);
  assert.equal((await k.T(L).close({ nodeId: S, id: a.id }, YES)).ok, false);
  assert.ok(k.terms.terminals.get(S)!.all.get(a.id)!.wire.alive);
  assert.ok(![...k.had.values()].join().includes("made up"), "nothing of it is stored");
  k.world.desktop(S).setLevel("run"); await breathe();
  assert.notEqual(to.get().phase.k, "live");
  assert.equal(to.line("late"), false);
  to.detach();
});

test("computer use and load: nothing by itself, and nothing about a chat that isn't this desktop's own", async () => {
  const k = setup(), who = ok(await k.app.desktop(S).connect()), rows = ok(await k.app.desktop(S).chats()).sessions, chat = rows.find((c) => c.id === IDS.longChat)!;
  const fine: Contact = { desktop: who, problem: null, readAt: 1 }, now = { access: "drive", received: null, chat, turn: { state: "live", id: "t1" } } as unknown as Parameters<typeof computerTarget>[3];
  const at = (n: object = {}, c: Contact = fine, row: Chat | null = null) => computerTarget(S, IDS.longChat, c, { ...now!, ...n }, row);
  assert.deepEqual(at(), { nodeId: S, chatId: IDS.longChat, level: "admin", turn: "t1", elsewhere: false, received: false });
  assert.equal(at({}, { ...fine, problem: { kind: "wrong_machine", message: "" } }), null, "another machine there, the level as before");
  assert.equal(at({ chat: null })!.level, null);
  for (const n of [{ received: "team" }, { access: "received" }, { access: "mirror" }]) { const t = at(n)!; assert.ok(t.received || t.elsewhere); k.looks.aim(t); await k.looks.look(); assert.equal(k.looks.get().problem?.kind, "not_asked"); }
  assert.ok(at({}, fine, { ...chat, mirror: { node: "x" } } as unknown as Chat)!.elsewhere);
  k.loads.aim(S); await k.checks.check(S, k.app.desktop(S));
  assert.ok(!k.paths().some((p) => /computer|sysinfo|servers?$|state$/.test(p)));
  k.looks.aim(at()!); await k.looks.look();
  assert.equal(k.looks.get().now?.seen.now, "driving");
  assert.deepEqual(k.paths().filter((p) => p.startsWith("POST")), []);
  assert.deepEqual(k.computers.get(S)!.effects, []);
});

test("Check again is two reads of that one desktop", async () => {
  const k = setup(), had = k.world.traffic.length;
  await k.checks.check(S, k.app.desktop(S));
  assert.deepEqual(k.world.traffic.slice(had).map((r) => [r.nodeId, r.method, r.path]), [[S, "GET", "/node/info"], [S, "GET", "/node/api/projects"]]);
});

test("a load goes with the way in, whichever screen heard of it, and an answer from before doesn't bring it back", async () => {
  const other = (k: ReturnType<typeof setup>) => k.app.desktop(S).projects();
  for (const lose of ["machine", "network", "removed"] as const) {
    const k = setup(), back = () => { k.world.impostors.delete(S); if (lose === "network") k.world.desktop(S).setNetwork("lan"); };
    k.loads.aim(S);
    assert.ok(await k.loads.ask());
    if (lose === "machine") k.world.impostors.add(S); else if (lose === "network") k.world.desktop(S).setNetwork("off"); else k.world.desktop(S).removeDevice();
    await other(k);
    assert.equal(shutOut(k.checks.get()[S]?.link?.value), true, lose);
    assert.deepEqual([k.loads.get().last, k.loads.get().asking], [null, false], lose);
    if (lose === "machine") {
      back(); await other(k);
      assert.equal(shutOut(k.checks.get()[S]?.link?.value), false);
      assert.equal(k.loads.get().last, null, "a new look needs a new press");
      // One on its way when another screen hears of it, and here again before it arrives.
      k.hold(/sysinfo/);
      const late = k.loads.ask(); await breathe();
      k.world.impostors.add(S); await other(k); back(); await other(k);
      k.hold(null); k.go();
      assert.equal(await late, false);
      assert.equal(k.loads.get().last, null);
      assert.ok(await k.loads.ask());
    }
  }
  // Another route's no, a desktop out of reach and another desktop's trouble take nothing away.
  const k = setup();
  k.loads.aim(S); await k.loads.ask();
  k.world.desktop(S).setLevel("run"); await k.app.desktop(S).chats();
  k.world.impostors.add(L); await k.app.desktop(L).projects();
  k.world.down.add("lan"); await other(k);
  assert.ok(k.loads.get().last);
  k.world.down.delete("lan");
  assert.ok(await k.loads.ask(), "Run is enough for it");
});

test("the dev servers' panel: folders of the chats listed, words without the command, and gone with the way in", async () => {
  const k = setup(), rows = ok(await k.app.desktop(S).chats()).sessions, listed = rows.map((c) => ({ machine: S, id: c.id, title: c.title ?? "" }));
  const got = chatsAt(S, [...listed, { machine: L, id: IDS.longChat, title: "Laptop's" }], (id) => rows.find((r) => r.id === id) ?? null);
  assert.equal(got.length, rows.length);
  assert.equal(got.find((c) => c.id === IDS.longChat)!.cwd, WT);
  assert.equal(chatsAt(S, listed, (id) => ({ ...rows.find((r) => r.id === id)!, origin: "device-run:x" }))[0]!.cwd, null);
  const turn = { id: "t", seq: 0, prompt: "Run it", status: "done", started: 1_798_000_000, elapsed: 1, cost: 0, sent_by: null, attachments: [], runtime: null } as unknown as Parameters<typeof foldTurn>[0];
  const shown = foldTurn(turn, [{ type: "tool", id: "r", name: "mcp__verify__Run", summary: LOUD, detail: LOUD, seq: 0, turn_id: "t", at: 1 }] as never, { live: false }), asked = lastAsked(shown)!;
  assert.equal(asked.what, "unclear");
  assert.doesNotMatch(JSON.stringify([shown, sayAsked(asked, 1_798_000_100)]), /mock-dev-password|npm run/);
  const who = ok(await k.app.desktop(S).connect()), now = { access: "drive", received: null, chat: rows[0]! } as never, need = { what: "dev servers", run: true };
  const run: Contact = { desktop: { ...who, rights: { ...who.rights, level: "run" } }, problem: null, readAt: 1 };
  assert.equal(workplace("Studio", run, now, null, need).ok, true);
  assert.equal(workplace("Studio", run, now, null, { what: "terminals" }).ok, false);
  assert.equal(workplace("Studio", { ...run, problem: { kind: "wrong_machine", message: "" } }, now, null, need).ok, false);
});

test("the terminal's own window is made again under the cover before a protected line can be typed", () => {
  // Android copies the cover to a Modal only when it makes one. smoke.mjs asks the phone itself for the flag.
  const of = (f: string) => readFileSync(new URL(`../terminals/${f}`, import.meta.url), "utf8");
  assert.match(of("TerminalPage.tsx"), /<Modal visible hardwareAccelerated=\{cover === "yes"\}/);
  assert.match(of("Keys.tsx"), /if \(m === "protected"\) onProtected\(\); setMode\(m\)/);
  assert.match(of("Protected.tsx"), /editable=\{live && !!seen && !busy && cover !== "wait"\}/);
});

test("a terminal has no way to the clipboard, and what is typed as protected is let go of with every send, whatever became of it", () => {
  for (const at of ["../terminals/", "../../../shared/terminals/"]) {
    const dir = new URL(at, import.meta.url);
    for (const f of readdirSync(dir)) {
      const code = readFileSync(new URL(f, dir), "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$|`[^`]*`/gm, "");
      assert.doesNotMatch(code, /clipboard|AsyncStorage|setItem|console\.\w+\(/i, f);
    }
  }
  assert.match(readFileSync(new URL("../terminals/Protected.tsx", import.meta.url), "utf8"), /a paste stays on the clipboard/);
});
