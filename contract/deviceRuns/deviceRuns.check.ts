/**
 * node --test contract/deviceRuns/deviceRuns.check.ts
 *
 * answers.json is the independent side: real_answers.py got it from the bridge's own code. The reader
 * is held to it, and so is the mock.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createDesktopClient, type Chat, type Desktop, type Problem, type QueueItem, type RunEvent, type SearchHit, type Turn } from "../../shared/node/index.ts";
import {
  CANCEL_TOOL, hostedEffects, hostedEntry, hostedFacts, hostedState, hostedSteps, hostedTitle, hostedWords, isHostedRun, LIST_TOOL, markTitle, markWords, mayShow, readHosted, readReturned, REPORT_SNIPPET,
  RUN_TOOL, safeHit, safePrompt, sendCardWords, sentEffects, sentLimits, sentRuns, sentSteps, sentSummary, sourceWords, withoutReport, withoutRunDetails, type Contact, type HostedRun, type TurnRead,
} from "../../shared/deviceRuns/index.ts";
import { createDemoWorld, IDS, manualClock } from "../mock/index.ts";
import { addDeviceRuns, PRIVATE, RUNS } from "./mock.ts";

interface Said { name: string; status?: number; body: any }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): any => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a.body; };
const NOW = 1_800_000_000, SECRETS = /PRIVATE|API_KEY|SAMPLE_ENV|MockDeviceRuns|\/home\/|https?:|sample@/;
const desk = (id: string, level: "run" | "work" | "admin"): Desktop => ({ info: { id, name: "Studio", level }, rights: { level, readChats: level !== "run", seeRunning: level === "admin", driveDesktopChats: level === "admin" } }) as Desktop;
const contact = (o: Partial<Contact> = {}): Contact => ({ desktop: desk("n", "admin"), problem: null, readAt: NOW - 10, ...o });
const rows = (): Chat[] => said("the chat list at admin").sessions;
const everyWord = (r: HostedRun, c: Contact, busy: boolean | null): string => {
  const s = hostedState(r, c, busy, NOW);
  return [hostedTitle(r), hostedWords(s, r, "Studio").text, sourceWords(c, "Studio", NOW).text, ...hostedFacts(r, "Studio", NOW).flat(), ...hostedEffects("Studio"), ...hostedSteps("Studio", true)].join("\n");
};

test("D01 the desktop's own rows: five runs, five states, and nothing the asker wrote", () => {
  const status = said("what is busy").status, runs = rows().map((r) => readHosted("n", r)!);
  assert.deepEqual(runs.map((r) => hostedState(r, contact(), r.chatId in status, NOW)), ["running", "done", "failed", "stopped", "cancelled"]);
  const { created: _, ...first } = { created: 0, ...runs[0]! };
  assert.deepEqual(first, { nodeId: "n", chatId: rows()[0]!.id, copyOf: null, run: "00000000-0000-0000-0000-000000000000", connection: "a0000000", by: "Sam Lee", repo: "sample/shop", pr: 81, commit: "0123456", task: "SH-12", end: null, started: 0 });
  for (const r of runs) assert.doesNotMatch(everyWord(r, contact(), true), SECRETS);
  assert.equal(hostedTitle(runs[0]!), "A teammate's device run · shop #81");
  assert.deepEqual(said("the chat list after a restart that lost the run").ends[0], "failed");
});

test("D02 running is said only while the desktop says so and the reading is fresh", () => {
  const r = readHosted("n", rows()[0])!, down: Problem = { kind: "unreachable", message: "" };
  assert.equal(hostedState(r, contact(), false, NOW), "no_end");
  assert.equal(hostedState(r, contact(), null, NOW), "no_end");
  for (const c of [contact({ readAt: NOW - 121 }), contact({ readAt: null }), contact({ problem: down }), contact({ saved: true })]) assert.equal(hostedState(r, c, true, NOW), "last_seen_running");
  assert.match(sourceWords(contact({ problem: down, readAt: NOW - 600 }), "Studio", NOW).text, /Studio doesn't answer.*read 10 min ago/);
  assert.match(sourceWords(contact({ saved: true }), "Studio", NOW).text, /restarted/);
  // An end on record stays one, however old the reading or busy the chat.
  assert.equal(hostedState(readHosted("n", rows()[1])!, contact({ problem: down }), true, NOW), "done");
});

test("D03 being on a list is no right: full access on that very desktop, asked now", () => {
  assert.deepEqual(said("the chat list at work").sessions.length, 5, "a phone at work gets these rows too");
  assert.equal(mayShow("n", contact()), "yes");
  assert.equal(mayShow("n", contact({ desktop: desk("n", "work") })), "no");
  assert.equal(mayShow("n", contact({ desktop: desk("other", "admin") })), "no");
  assert.equal(mayShow("n", contact({ desktop: null })), "not_known");
  for (const p of [{ kind: "refused", why: "unpaired", message: "" }, { kind: "not_paired", message: "" }, { kind: "access", message: "" }, { kind: "wrong_machine", message: "" }] as Problem[]) assert.equal(mayShow("n", contact({ problem: p })), "no", p.kind);
  assert.equal(mayShow("n", contact({ problem: { kind: "unreachable", message: "" } })), "yes", "it stays, marked as old");
});

test("D04 hosted is told by the exact origins, never by a title, and asking for a run isn't hosting one", () => {
  assert.ok(isHostedRun({ id: "a", origin: "device-run:a0000000" }) && isHostedRun({ id: "a", origin: "mirror:m", mirror: { node: "m", origin: "device-run:a0000000" } }));
  for (const origin of ["dashboard", "team:a", "rivendell:team", "device-running", "node:x", "device:x", null]) assert.equal(hostedEntry("n", { id: "a", origin, title: "Device run · device-run:a", device: { outcome: "done" } }), null, String(origin));
  const copy = readHosted("laptop", { id: "a", origin: "mirror:studio", mirror: { node: "studio", origin: "device-run:a" }, device: { by: "X" } })!;
  assert.deepEqual([copy.copyOf, copy.by, hostedState(copy, contact(), true, NOW)], ["studio", null, "elsewhere"]);
});

test("D05 a row that is odd shows less, not more", () => {
  const odd = readHosted("n", { id: "a", origin: "device-run:a", created: "x", device: { request: "../x", instance: "b", by: "see https://example.com", repo: "a/b/c", sha: "zz", pr: -1, task: { key: "x y" }, outcome: "melted" } })!;
  assert.deepEqual({ ...odd, nodeId: 0, chatId: 0 }, { nodeId: 0, chatId: 0, copyOf: null, run: null, connection: null, by: null, repo: null, pr: null, commit: null, task: null, end: "other", started: null });
  assert.equal(readHosted("n", { id: "a", origin: "device-run:a", device: { by: `Sam${String.fromCharCode(0x202e)}\nLee` } })!.by, "Sam Lee");
  assert.equal(readHosted("n", { id: "a", origin: "device-run:a" })!.end, null, "an older desktop sends no facts");
  assert.equal(readHosted("n", { id: "a/b", origin: "device-run:a" }), null);
});

const turnOf = (id: string, events: RunEvent[], o: Partial<Turn> = {}, live = false): TurnRead => ({ turn: { id, prompt: "p", started: NOW - 300, sent_by: null, ...o }, events, live });

test("D06 a call that ended is asked for, never sent: the desktop's own answers end alike", () => {
  const c = said("calls in a chat") as Record<string, RunEvent[]>;
  const s = sentRuns({ nodeId: "n", chatId: "c" }, [turnOf("t", [...c.sent!, ...c.refused!, ...c.broken!, ...c.cancel!, ...c.list!])]);
  assert.deepEqual(s.marks.map((m) => [m.k, "state" in m && m.state]), [["cancel", "answered"], ["asked", "failed"], ["asked", "answered"], ["asked", "answered"]]);
  assert.equal(sentSummary(s), "3 asked for");
  for (const m of s.marks) assert.doesNotMatch(markWords(m).text, /^Sent|taken|running/i);
  assert.equal(sentRuns({ nodeId: "n", chatId: "c" }, [turnOf("t", [c.sent![0]!], {}, true)]).marks[0]!.k === "asked" && markWords(sentRuns({ nodeId: "n", chatId: "c" }, [turnOf("t", [c.sent![0]!], {}, true)]).marks[0]!).text, "Being asked for now. The code may already be on its way");
  assert.match(markWords(sentRuns({ nodeId: "n", chatId: "c" }, [turnOf("t", [c.sent![0]!])]).marks[0]!).text, /no answer on record/);
  assert.equal(sentSummary(sentRuns({ nodeId: "n", chatId: "c" }, [turnOf("t", c.list!)])), null);
});

test("D07 what came back: by the bridge's sender and first line, without the report", () => {
  const turns = said("the turns that brought reports").turns as Turn[];
  const s = sentRuns({ nodeId: "n", chatId: "c" }, turns.map((t) => ({ turn: { ...t, started: NOW }, events: [], live: false })), { partial: true });
  assert.deepEqual(s.marks.map((m) => m.k === "returned" && [m.end, m.device, m.minutes, m.waits]), [["cancelled", null, null, false], ["failed", "Sam's Mac", null, false], ["done", "Mac mini", 12, false]]);
  assert.equal(sentSummary(s), "3 came back, in what is loaded");
  // A person who types the same words isn't Mystical.
  assert.equal(sentRuns({ nodeId: "n", chatId: "c" }, [turnOf("t", [], { prompt: turns[0]!.prompt, sent_by: "dashboard" })]).marks.length, 0);
  assert.deepEqual(readReturned("Something newer"), { end: null, device: null, minutes: null });
  const queued = (said("as queue rows") as QueueItem[]).map((q) => ({ ...q, created: NOW }));
  const waits = sentRuns({ nodeId: "n", chatId: "c" }, [], { queue: [...queued, { ...queued[0]!, id: "x", surface: "dashboard" }, { ...queued[0]!, id: "y", status: "running" }] });
  assert.deepEqual(waits.marks.map((m) => m.k === "returned" && m.waits), [true, true, true]);
  for (const q of queued) assert.doesNotMatch(JSON.stringify(withoutReport(q)), SECRETS);
  assert.equal(withoutReport({ ...queued[0]!, surface: "dashboard" }).text, queued[0]!.text);
});

test("D08 in the chat itself the ask and the report are gone, everything else is the same object", () => {
  const c = said("calls in a chat") as Record<string, RunEvent[]>, [t] = said("the turns that brought reports").turns as Turn[];
  const other: RunEvent[] = [{ type: "tool", id: "b", name: "Bash", summary: "ls" }, { type: "tool_done", id: "b", output: "x" }, { type: "text", text: "done" }];
  const steer = { type: "steer", text: t!.prompt, sent_by: "mystical:device", images: ["/home/you/1.png"], at: 5 };
  const safe = withoutRunDetails(t!, [...c.sent!, ...c.broken!, ...c.cancel!, ...other, steer]);
  assert.doesNotMatch(JSON.stringify(safe), SECRETS);
  assert.deepEqual(safe.events.slice(6, 9), other);
  assert.ok(safe.events[6] === other[0]);
  assert.deepEqual(safe.events.map((e) => (e as { id?: string }).id).slice(0, 4), ["a1", "a1", "a3", "a3"], "a step still finds its end");
  assert.equal((safe.events[3] as { is_error?: boolean }).is_error, true);
  const plain = turnOf("t", other).turn as Turn, same = withoutRunDetails(plain, other);
  assert.ok(same.turn === plain && same.events === other);
  // An end without an id belongs to the newest open call, as in the chat's fold.
  const bare = withoutRunDetails(plain, [{ type: "tool", name: RUN_TOOL, summary: "PRIVATE" }, { type: "tool", id: "b", name: "Bash", summary: "ls" }, { type: "tool_done", id: "b", output: "kept" }, { type: "tool_done", stat: "PRIVATE" }]);
  assert.doesNotMatch(JSON.stringify(bare), SECRETS);
  assert.match(JSON.stringify(bare), /kept/);
  assert.deepEqual(safePrompt({ prompt: "mine", sent_by: null }), { text: "mine", byMystical: false });
  assert.doesNotMatch(safePrompt(t!).text, SECRETS);
});

test("D09 search: a hosted run's hits go, a report's words go, the rest stays", () => {
  const hit = (snippet: string): SearchHit => ({ nodeId: "n", chatId: "c", project: "/", title: "T", snippet, at: 1, kind: "prompt", message: null });
  assert.equal(safeHit(hit("PRIVATE"), "n", rows()[0]), null);
  assert.equal(safeHit(hit("…The device run you sent finished on `X`: Done. PRIVATE"), "n", { id: "c", origin: "dashboard" })!.snippet, REPORT_SNIPPET);
  assert.equal(safeHit(hit("PRIVATE"), "n", { id: "c", origin: "dashboard" }, true)!.snippet, REPORT_SNIPPET);
  const h = hit("basket");
  assert.ok(safeHit(h, "n", null) === h);
});

test("D10 what is said before and after a run names the .env files, whose account, and what follows", () => {
  const all = [...sentEffects("Studio"), ...sentLimits("Studio"), ...sentSteps("Studio")].join(" ");
  for (const x of [/\.env files too/, /owner's Claude account/, /pull request/, /goes on with it by itself/, /can't be matched/]) assert.match(all, x);
  assert.match(sendCardWords("Studio")[2]!, /\.env/, "SendRunNote shows this line without a press");
  assert.match(hostedEffects("Studio").join(" "), /Claude account picked on Studio/);
  assert.match(hostedSteps("Studio", true).join(" "), /STOP RUN/);
  assert.doesNotMatch(hostedSteps("Studio", false).join(" "), /STOP RUN/);
});

test("D11 the mock through the app's own client: two desktops, one id, and no run's chat is ever read", async () => {
  const clock = manualClock(), world = createDemoWorld({ clock, latencyMs: 0 }), there = addDeviceRuns(world, clock), now = clock.now() / 1000;
  const of = async (nodeId: string) => {
    const c = createDesktopClient(world.link, nodeId), who = await c.connect(), list = await c.chats();
    assert.ok(who.ok && list.ok);
    return { c, desktop: who.value, contact: { desktop: who.value, problem: null, readAt: now } satisfies Contact, entry: (id: string) => hostedEntry(nodeId, list.value.sessions.find((s) => s.id === id)) };
  };
  const studio = await of(IDS.studio), laptop = await of(IDS.laptop), running = await studio.c.running();
  assert.ok(running.ok);
  const state = (id: string) => hostedState(studio.entry(id)!.run, studio.contact, id in running.value.status, now);
  assert.deepEqual([RUNS.going, RUNS.done, RUNS.failed, RUNS.stopped, RUNS.cancelled].map(state), ["running", "done", "failed", "stopped", "cancelled"]);
  assert.deepEqual([studio.entry(RUNS.done)!.run.end, laptop.entry(RUNS.done)!.run.end], ["done", null], "the same id is another run on Laptop");
  assert.deepEqual([mayShow(IDS.studio, studio.contact), mayShow(IDS.laptop, laptop.contact)], ["yes", "no"]);
  assert.equal(laptop.entry(RUNS.copy)!.run.copyOf, IDS.studio);
  assert.equal(studio.entry(RUNS.asked), null);
  const page = await studio.c.chat(RUNS.asked);
  assert.ok(page.ok);
  const reads = page.value.turns.map((turn): TurnRead => ({ turn, events: page.value.events.filter((e) => e.turn_id === turn.id), live: false })), sent = sentRuns({ nodeId: IDS.studio, chatId: RUNS.asked }, reads);
  assert.equal(sentSummary(sent), "3 asked for, 2 came back");
  const drawn = [...sent.marks.flatMap((m) => [markTitle(m), markWords(m).text]), JSON.stringify(reads.map((r) => withoutRunDetails(r.turn as Turn, r.events))), ...[RUNS.going, RUNS.done].map((id) => everyWord(studio.entry(id)!.run, studio.contact, true))].join("\n");
  assert.ok(!drawn.includes(PRIVATE) && !SECRETS.test(drawn));
  assert.deepEqual([...there.values()].flatMap((d) => d.opened), []);
  await studio.c.chat(RUNS.done);
  assert.equal(there.get(IDS.studio)!.opened.length, 1, "the mock would have seen it");
});

test("D12 the mock's rows and events have the recorded shape, and the screens can't ask for anything", () => {
  const clock = manualClock(), world = createDemoWorld({ clock, latencyMs: 0 });
  addDeviceRuns(world, clock);
  const mine = world.desktop(IDS.studio)["chats"].get(RUNS.going)!.chat as unknown as Record<string, unknown>, real = rows()[0] as unknown as Record<string, unknown>;
  assert.deepEqual(Object.keys(mine.device as object).sort(), Object.keys(real.device as object).sort());
  assert.equal(mine.origin, real.origin);
  const names = new Set((Object.values(said("calls in a chat")) as RunEvent[][]).flat().map((e) => (e as { name?: string }).name).filter(Boolean));
  assert.deepEqual([...names].sort(), [CANCEL_TOOL, LIST_TOOL, RUN_TOOL]);
  for (const dir of ["../../shared/deviceRuns/", "../../mobile/src/deviceRuns/"]) for (const f of readdirSync(new URL(dir, import.meta.url))) {
    const code = readFileSync(new URL(dir + f, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(code, /\.request\(|\bfetch\(|createDesktopClient|\/node\/api|Linking|AsyncStorage|console\.|Clipboard|contract\//, f);
  }
});
