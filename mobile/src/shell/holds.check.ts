/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/holds.check.ts
   One chat that several parts can set to work: what holds it for one of them holds it for all, joined as App.tsx joins them. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addFlows } from "../../../contract/flows/mock.ts";
import { addLimits, LIMIT_CHATS, limitChats, stopLimitChats } from "../../../contract/limitRecovery/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addProfiles } from "../../../contract/profiles/mock.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { addTeam, HELPERS, STUDIO } from "../../../contract/team/mock.ts";
import type { Contact } from "../../../shared/deviceRuns/index.ts";
import type { Ask } from "../../../shared/flows/index.ts";
import { createMystical, withholdReceived } from "../../../shared/node/index.ts";
import { HOLDS_KEY, MAY_ARRIVE_MS, openHolds, STARTS_KEY, type ProfilesClient } from "../../../shared/profiles/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createTeamClient, heldOf, type Ask as TeamAsk, type TeamClient, type TeamResult } from "../../../shared/team/index.ts";
import { UNCONFIRMED } from "../controls/mode.ts";
import { createPhoneControls } from "../controls/phone.ts";
import { queueTargetFrom } from "../controls/queue.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { createLimits } from "../limitRecovery/limits.ts";
import { createFlows } from "./flowHub.ts";
import { anyHold, folderCheck, pressStop } from "./team.ts";

const S = IDS.studio, L = IDS.laptop, NOTES = IDS.shortChat, LIMITED = LIMIT_CHATS.asks, YES = { confirmed: true, free: true, plain: true } as const;
const START: Ask = { do: "flow", flow: "fix", prompt: "Sort them once more", bold: false, preset: false, replaces: null };

/** `blind`: neither the login record nor, at the start, the list of paired desktops can be read. The lists of the app come back later. */
async function setup(blind = false) {
  const clock = manualClock(), specs = demoDesktops(), studio = specs.find((d) => d.id === S)!;
  studio.chats.push(...limitChats(clock.now() / 1000));
  specs.find((d) => d.id === L)!.chats[0]!.chat.id = NOTES; // one id on both desktops
  const world = createMockWorld(specs, { clock, latencyMs: 0 });
  for (const n of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[n]; world.desktop(IDS[n]).openCode(grant, code, true); world.pairNow(IDS[n], grant); }
  world.desktop(L).setLevel("admin");
  addProjects(world, demoProjects()); addProfiles(world); addFlows(world, undefined, clock);
  world.desktop(L).experimental = true;
  const team = addTeam(world, { [S]: STUDIO, [L]: { on: true, chats: { [NOTES]: STUDIO.chats![NOTES]! } } }, clock);
  const stops = addLimits(world); stopLimitChats(stops, clock.now() / 1000);
  const kept = new Map<string, string>(), storage = { getItem: async (k: string) => { if (blind && k === HOLDS_KEY) throw new Error("locked"); return kept.get(k) ?? null; }, setItem: async (k: string, v: string) => { kept.set(k, v); }, removeItem: async (k: string) => { kept.delete(k); } };
  const pins = pinWorktrees(withholdReceived(quietLink(world.link))), link = ruleless(pins.link), app = createMystical({ link, pairing: world.pairing });
  const machines = async () => { if (blind) throw new Error("locked"); return [S, L]; }, holds = openHolds({ storage, machines, now: clock.now }), starts = openHolds({ storage, machines, now: clock.now, key: STARTS_KEY });
  const controls = createPhoneControls({ app, holds, starts, queueTarget: queueTargetFrom(pins), stopRoute: (id, chatId) => teamOn(id).stopRoute({ chatId }), now: clock.now }), contacts = new Map<string, Contact>();
  for (const id of [S, L]) { const got = await controls.app.desktop(id).connect(); assert.ok(got.ok); contacts.set(id, { desktop: got.value, problem: null, readAt: 1 }); }
  const flows = createFlows({ link, over: (l, id) => createMystical({ link: l, pairing: world.pairing }).desktop(id), contact: (id) => contacts.get(id)!, pins, begin: controls.begin, starting: controls.starting, blocked: controls.blocked, staged: () => 0 });
  const limits = createLimits({ link, locked: () => null, barred: () => null, folder: pins.mayRun, held: controls.unsettled, store: storage, now: clock.now });
  const teams = new Map<string, TeamClient>(), teamOn = (id: string): TeamClient => {
    let c = teams.get(id);
    if (!c) teams.set(id, c = createTeamClient({ link: pins.link, desktop: controls.app.desktop(id), guard: anyHold(controls.blocked, (n) => controls.blocked(n)), folder: folderCheck(pins, id), carry: (ids, act) => controls.carrying(id, ids, act) }));
    return c;
  };
  await holds.ready.catch(() => { assert.ok(blind); }); await starts.ready;
  /** A flow whose answer is lost on the way back. */
  const lose = async (chatId: string) => {
    const got = await flows.on(S).prepare({ chatId }, START); assert.ok(got.ok, got.ok ? "" : got.problem.message);
    world.lose("reply", (r) => r.path.endsWith("/run"));
    assert.equal((await flows.desk.send(flows.on(S), got.value, YES)!).phase, "unsure");
  };
  const mode = async (id: string, to: string) => {
    const chats = await controls.app.desktop(id).chats(); assert.ok(chats.ok);
    const chat = chats.value.sessions.find((c) => c.id === NOTES)!;
    const was = { model: chat.model ?? null, mode: chat.permission_mode ?? null, effort: chat.effort ?? null, profile: chat.profile_id ?? null };
    return controls.pick(id, chat, { desktop: "Studio", pick: { permissionMode: to }, was, still: () => true });
  };
  /** Every request that sets a mode; a read of one goes by the same route. */
  const modes = () => world.traffic.filter((r) => /session\/settings$/.test(r.path) && "permission_mode" in (r.body as object)).length;
  return { clock, kept, world, controls, holds, starts, flows, limits, team, teamOn, lose, mode, modes };
}

test("a lost start keeps the mode it was reviewed with: only Plan can be picked, until a person has looked", async () => {
  const k = await setup(); await k.lose(NOTES);
  const no = await k.mode(S, "acceptEdits");
  assert.equal(no.state, "refused"); assert.match(no.state === "refused" ? no.message : "", /no answer came/); assert.equal(k.modes(), 0);
  const past = await k.controls.app.desktop(S).controls.choose(NOTES, { permissionMode: "bypassPermissions", confirmed: true });
  assert.equal(past.ok, false, "nor past the picker"); assert.equal(k.modes(), 0);
  assert.equal((await k.mode(L, "acceptEdits")).state, "set", "the same id on another desktop is another chat");
  assert.equal((await k.mode(S, "plan")).state, "set", "that one takes away only");
  k.clock.step(MAY_ARRIVE_MS + 1);
  assert.equal((await k.mode(S, "acceptEdits")).state, "refused", "time alone lets nothing go");
  assert.equal(k.controls.startSeen(S, NOTES), true); assert.equal((await k.mode(S, "acceptEdits")).state, "set");
});

test("a lost start holds a profile's change on that whole desktop while it can arrive, and on no other", async () => {
  const k = await setup(); await k.lose(NOTES);
  let went = 0;
  const on = (nodeId: string) => k.controls.holding({ nodeId, apply: async () => { went++; return { state: "stale" }; } } as unknown as ProfilesClient);
  const edit = { change: { do: "edit" } } as Parameters<ProfilesClient["apply"]>[0], sure = { confirmed: true } as Parameters<ProfilesClient["apply"]>[1];
  assert.equal((await on(S).apply(edit, sure)).state, "refused"); assert.equal(went, 0);
  await on(L).apply(edit, sure); assert.equal(went, 1);
  k.clock.step(MAY_ARRIVE_MS + 1); await on(S).apply(edit, sure); assert.equal(went, 2, "nothing can arrive any more, and the chat itself still waits for a look");
  assert.ok(k.controls.blocked(S, NOTES));
});

test("a lost start holds an answer to a usage limit that lets its chat go on, and never the one that keeps it stopped", async () => {
  const k = await setup(), c = k.limits.at(S);
  assert.equal((await c.review(LIMITED, { do: "wait" })).ok, true);
  k.starts.start({ nodeId: S, chatId: LIMITED }); k.starts.end({ nodeId: S, chatId: LIMITED, outcome: "unsure" });
  const wait = await c.review(LIMITED, { do: "wait" }); assert.equal(wait.ok, false); assert.match(wait.ok ? "" : wait.problem.message, /flow or review/);
  assert.equal((await c.review(LIMITED, { do: "stay" })).ok, true);
});

const won = <T>(r: TeamResult<T>): T => { assert.ok(r.ok, r.ok ? "" : r.problem.message); return r.value; };
const saidNo = (r: TeamResult<unknown>): string => (r.ok ? "ok" : r.problem.message);
const TABLES: TeamAsk = { do: "message", to: { id: HELPERS.tables, name: "Tables" }, text: "Go on." };

test("a lost start holds all that sets its agents to work, on that desktop only, and a Stop neither waits for it nor lets it go", async () => {
  const k = await setup(), c = k.teamOn(S), at = { chatId: NOTES }, b = won(await c.open(at)).team, seen = b.state === "on" ? heldOf(b.messages) : [];
  assert.equal(seen.length, 2);
  const before = won(await c.prepare(at, TABLES));                      // reviewed before the start was lost
  await k.lose(NOTES);
  const team = () => k.world.traffic.filter((r) => r.method === "POST" && /channel|chat\/config/.test(r.path)).map((r) => `${r.nodeId === S ? "S" : "L"} ${r.path.split("/api/")[1]}`);
  assert.match(saidNo(await c.commit(before, { confirmed: true, free: true })), /flow or review was started/);
  for (const ask of [TABLES, { do: "release", seen }, { do: "limit", change: { key: "max_hops", from: 10, to: 20 } }] as TeamAsk[]) assert.match(saidNo(await c.prepare(at, ask)), /flow or review was started/, ask.do);
  assert.deepEqual(team(), []);
  const l = k.teamOn(L); won(await l.commit(won(await l.prepare(at, TABLES)), { confirmed: true, free: true }));
  won(await c.commit(won(await c.prepare(at, { do: "stop-all" })), { confirmed: true, free: true }));
  assert.deepEqual(team(), ["L channel/send", "S channel/stop"]);
  assert.match(k.controls.blocked(S, NOTES) ?? "", /flow or review/, "the start may still arrive after the Stop");
  k.clock.step(MAY_ARRIVE_MS + 1);
  assert.match(saidNo(await c.prepare(at, TABLES)), /Look at this chat/);
  assert.equal(k.controls.startSeen(S, NOTES), true);
  won(await c.commit(won(await c.prepare(at, TABLES)), { confirmed: true, free: true }));
  assert.equal(team().at(-1), "S channel/send");
});

test("a plain Stop under a lost start is that one turn's and is no look at the chat", async () => {
  const k = await setup(), desk = k.world.desktop(S); await k.lose(NOTES);
  const job = desk.turnsOf(NOTES).at(-1)!.id, led: unknown[] = [], stop = async () => { await k.controls.app.desktop(S).stop(job); };
  await pressStop(k.teamOn(S), { chatId: NOTES, job, helper: null }, stop, (ask) => led.push(ask));
  assert.deepEqual([led, k.world.traffic.filter((r) => /interrupt|cancel/.test(r.path)).map((r) => r.path.split("/api/")[1])], [[], [`run/${job}/interrupt`]]);
  assert.ok(k.controls.blocked(S, NOTES));
  // With a prompt in line the turn's end could start work, so it is looked at first, and that is held.
  desk.sendThere(NOTES, "Work on."); desk.queueThere(NOTES, "And then this.");
  const next = desk.turnsOf(NOTES).at(-1)!.id;
  await pressStop(k.teamOn(S), { chatId: NOTES, job: next, helper: null }, stop, (ask) => led.push(ask));
  assert.deepEqual(led, [{ do: "stop", who: { id: NOTES, name: "main" }, job: next }]);
  assert.match(saidNo(await k.teamOn(S).prepare({ chatId: NOTES }, led[0] as TeamAsk)), /^Not stopped, because this can start work again\. .*flow or review/);
});

test("neither the login record nor the paired list read: it says that it can't confirm, holds on, and leaves the safe ways out", async () => {
  const k = await setup(true), desk = k.world.desktop(S), d = k.controls.app.desktop(S), view = () => k.controls.modes.of(S, NOTES).get();
  const said = async () => {
    assert.equal(k.controls.blocked(S, NOTES), UNCONFIRMED); assert.deepEqual([view().moving, view().unread, view().until], [true, true, null], "locked as before, and said for what it is");
    const got = await d.send({ chatId: NOTES, project: "/notes", prompt: "Go on", key: "words-0001" }); assert.equal(got.ok, false); assert.equal(got.ok ? "" : got.problem.message, UNCONFIRMED);
    const pick = await k.mode(S, "plan"); assert.equal(pick.state === "refused" ? pick.message : "", `Nothing was sent. ${UNCONFIRMED}`);
    const edit = await k.controls.holding({ nodeId: S, apply: async () => assert.fail("it left") } as unknown as ProfilesClient).apply({ change: { do: "edit" } } as Parameters<ProfilesClient["apply"]>[0], { confirmed: true } as Parameters<ProfilesClient["apply"]>[1]);
    assert.equal(edit.state === "refused" ? edit.problem.message : "", UNCONFIRMED);
  };
  await said(); k.clock.step(MAY_ARRIVE_MS + 1); await said();
  assert.equal(k.holds.agreed(S, NOTES, k.clock.now()), false, "no look lets it go before it is read");
  const c = k.limits.at(S); assert.equal((await c.review(LIMITED, { do: "wait" })).ok, false);
  const stay = await c.review(LIMITED, { do: "stay" }); assert.ok(stay.ok); assert.equal((await c.apply(stay.value, { confirmed: true })).state, "done");
  desk.sendThere(NOTES, "Work on."); const led: unknown[] = [], job = desk.turnsOf(NOTES).at(-1)!.id, stop = async () => { assert.ok((await d.stop(job)).ok); };
  await pressStop(k.teamOn(S), { chatId: NOTES, job, helper: null }, stop, (ask) => led.push(ask));
  assert.deepEqual(led, [], "a Stop that sets nothing off goes at once");
  desk.sendThere(NOTES, "Work on."); desk.queueThere(NOTES, "And then this."); const next = desk.turnsOf(NOTES).at(-1)!.id;
  const no = saidNo(await k.teamOn(S).prepare({ chatId: NOTES }, { do: "stop", who: { id: NOTES, name: "main" }, job: next }));
  assert.ok(no.startsWith(`Not stopped, because this can start work again. ${UNCONFIRMED}`), no);
  assert.equal(k.kept.has(HOLDS_KEY), false, "and nothing was written over what is there");
  assert.deepEqual(k.world.traffic.filter((r) => /api\/(run|send)$|profiles|notices$|interrupt/.test(r.path) && r.method === "POST").map((r) => r.path.split("/api/")[1]), ["notices", `run/${job}/interrupt`]);
});

test("no flow starts in a chat while words to its agents are on their way", async () => {
  const k = await setup(); let arrive = () => {};
  const going = k.controls.carrying(S, [NOTES], () => new Promise<void>((ok) => { arrive = ok; }));
  const no = await k.controls.begin(S, { chatId: NOTES, prompt: "x" } as Parameters<typeof k.controls.begin>[1]);
  assert.equal(no.ok, false); assert.match(no.ok ? "" : no.problem.message, /on its way there/); assert.equal(k.controls.startOf(S, NOTES), null);
  arrive(); await going;
  assert.equal(k.world.traffic.some((r) => /api\/(run|send)$/.test(r.path)), false);
});

test("the app gives every part the same holds", () => {
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(app, /holds\.blocked/, "that one knows nothing of a lost start");
  assert.equal(app.match(/held: controls\.unsettled/g)!.length, 2, "background commands, and what waits for what");
  assert.match(app, /folder: pins\.mayRun, held: waits\.limit,/, "usage limits, which also wait for a login's change");
  assert.match(app, /teamHold = anyHold\(controls\.blocked, \(nodeId\) => controls\.blocked\(nodeId\)\)/); assert.match(app, /guard: teamHold, folder: folderCheck\(pins, id\), carry: \(chatIds, act\) => controls\.carrying\(id, chatIds, act\)/);
  assert.match(app, /<QueueOf [^>]*?onClose=\{closeQueue\}\s+onReviewStop=/, "the queue opened from a usage limit has the same way to look first");
});
