/**
 * node --test contract/deviceRuns/deviceRuns.check.ts
 *
 * answers.json is the independent side: real_answers.py got it from the bridge's own code. The reader
 * is held to it, and so is the mock.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createDesktopClient, sameCard, type Card, type Chat, type Desktop, type Problem, type QueueItem, type RunEvent, type SearchHit, type Turn } from "../../shared/node/index.ts";
import {
  CANCEL_TOOL, chatAt, chatKind, CUT_SNIPPET, deviceTool, hostedEffects, hostedEntry, hostedFacts, hostedState, hostedSteps, hostedTitle, hostedWords, isHostedRun, LIST_TOOL, markTitle, markWords, mayShow, readHosted, readReturned, REPORT_SNIPPET,
  RUN_TOOL, safeHit, safePrompt, sendCardWords, sentEffects, sentLimits, sentRuns, sentSteps, sentSummary, sourceWords, UNKNOWN_SNIPPET, UNKNOWN_TITLE, withoutReport, withoutRunDetails, type Contact, type HostedRun, type TurnRead,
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

const ORDINARY = { id: "c", origin: "dashboard", title: "T" };
const hitOf = (o: Partial<SearchHit> = {}): SearchHit => ({ nodeId: "n", chatId: "c", project: "/p", title: "T", snippet: "basket", at: 1, kind: "prompt", message: { nodeId: "n", project: "/p", chatId: "c", turnId: "t", seq: null }, ...o });
const only = (...r: unknown[]) => (nodeId: string) => (nodeId === "n" ? r : null);

test("D09 search: the desktop's own snippets, from deep in a report and from its start, in a chat that isn't read", () => {
  const real = (name: string): SearchHit[] => said(name).hits.map((h: { session_id: string; title: string; kind: SearchHit["kind"]; snippet: string }) => hitOf({ title: h.title, kind: h.kind, snippet: h.snippet }));
  const [deep] = real("a search deep in a report"), [start] = real("a search at a report's start");
  assert.match(deep!.snippet, /^….*needle/);
  assert.doesNotMatch(deep!.snippet, /device run/, "nothing in it says what it is");
  const a = safeHit(deep!, only(ORDINARY))!, b = safeHit(start!, only(ORDINARY))!;
  assert.deepEqual([a.snippet, a.kind, a.withheld, a.opens], [CUT_SNIPPET, null, true, true]);
  assert.deepEqual([b.snippet, b.withheld], [REPORT_SNIPPET, true]);
  assert.ok(!JSON.stringify([a, b]).includes("needle"));
  // Once its message is loaded, its sender decides, in both directions.
  assert.equal(safeHit(deep!, only(ORDINARY), { sent_by: "mystical:device" })!.snippet, REPORT_SNIPPET);
  assert.equal(safeHit(deep!, only(ORDINARY), { sent_by: null })!.snippet, deep!.snippet);
  assert.equal(safeHit(deep!, only(ORDINARY), {})!.snippet, CUT_SNIPPET, "a message without a sender field proves nothing");
  assert.equal(safeHit({ ...deep!, kind: "steer" }, only(ORDINARY))!.snippet, CUT_SNIPPET);
  assert.equal(safeHit({ ...deep!, kind: null }, only(ORDINARY))!.snippet, CUT_SNIPPET);
  // Ordinary words stay: a message from its start, and what the agent said.
  for (const h of [hitOf(), hitOf({ kind: "text", snippet: "…the basket…" }), hitOf({ kind: "result", snippet: "…the basket…" })]) assert.deepEqual(safeHit(h, only(ORDINARY)), { ...h, withheld: false, opens: true });
  assert.equal(said("a search at work").hits, undefined, "search takes admin");
});

test("D13 a chat that can't be placed gives nothing of the hit, and doesn't open", () => {
  const secret = hitOf({ title: "PRIVATE title", snippet: "PRIVATE words", kind: "text", project: "/PRIVATE" });
  const extra = { ...secret, preview: "PRIVATE new field" } as SearchHit;
  const device = rows()[0]!, lists = {
    "no list": () => null, "not in the list": only(), "another chat": only({ id: "d", origin: "dashboard" }), "no origin": only({ id: "c" }), "null origin": only({ id: "c", origin: null }), "empty origin": only({ id: "c", origin: "" }),
    "odd origin": only({ id: "c", origin: 7 }), "unfamiliar origin": only({ id: "c", origin: "device_run" }), "a copy of nothing said": only({ id: "c", origin: "mirror:x", mirror: { node: "x" } }), "a run's details elsewhere": only({ ...ORDINARY, device: (device as unknown as { device: unknown }).device }),
    "twice, once unclear": only(ORDINARY, { id: "c", origin: null }), "only another desktop has that id": (n: string) => (n === "m" ? [ORDINARY] : []),
  };
  for (const [why, l] of Object.entries(lists)) {
    assert.deepEqual(chatAt("n", "c", l), { k: "unknown", title: UNKNOWN_TITLE }, why);
    const got = safeHit(extra, l, { sent_by: null })!;
    assert.deepEqual(got, { nodeId: "n", chatId: "c", project: null, title: UNKNOWN_TITLE, snippet: UNKNOWN_SNIPPET, at: 1, kind: null, message: null, withheld: true, opens: false }, why);
  }
  // One id on two desktops: an ordinary chat on one, a teammate's run on the other.
  const two = (n: string) => (n === "n" ? [ORDINARY] : n === "m" ? [{ ...device, id: "c" }] : []);
  assert.equal(safeHit(secret, two)!.snippet, "PRIVATE words");
  assert.equal(safeHit({ ...secret, nodeId: "m" }, two), null);
  assert.equal(safeHit(secret, only(ORDINARY, { ...device, id: "c" })), null, "hosted wins over a second row");
  assert.equal(safeHit(secret, only({ id: "c", origin: "mirror:x", mirror: { node: "x", origin: "device-run:a" } })), null);
  for (const origin of ["dashboard", "telegram", "bot", "miniapp", "browser", "vscode", "terminal", "automation", "butler", "helper", "work", "ticket", "ticket-merge", "preview-queue", "rivendell", "rivendell:a", "node:a", "team:a", "api:a"]) assert.equal(chatKind({ id: "c", origin }), "ordinary", origin);
  // A desktop's search does find a hosted run, with the asker's words as its title.
  const hosted = said("a search in a hosted run").hits as { session_id: string; title: string; snippet: string }[];
  assert.ok(hosted.length && hosted.every((h) => h.title === "PRIVATE ASK"));
  for (const h of hosted) assert.equal(safeHit(hitOf({ chatId: h.session_id, title: h.title, snippet: h.snippet }), (n) => (n === "n" ? rows() : null)), null);
});

test("D16 an adopted chat and Telegram's own open by the desktop's real rows, and nothing that only has their name", () => {
  const list = (name: string) => said(name).sessions as (Chat & { device: unknown; team: unknown })[], id = (x: string) => x.repeat(32);
  const kinds = (name: string) => Object.fromEntries(list(name).map((r) => [r.id[0], [r.origin?.replace(/:.*/, "") ?? null, chatKind(r)]]));
  assert.deepEqual(kinds("a list before a turn from here"), { a: ["vscode", "ordinary"], b: ["terminal", "ordinary"], c: [null, "ordinary"] });
  assert.deepEqual(kinds("a list after it"), { a: ["bridge", "ordinary"], b: ["bridge", "ordinary"], c: [null, "ordinary"], d: ["mirror", "ordinary"], e: ["mirror", "unknown"] });
  // The history says neither `device` nor `team`: enough for a chat begun here, not for these. Beside the list's row it takes nothing away.
  const past = list("the history after it");
  assert.ok(past.length >= 4 && past.every((r) => !("device" in r) && !("team" in r)));
  assert.deepEqual(["a", "c"].map((x) => chatAt("n", id(x), only(...past)).k), ["unknown", "unknown"]);
  assert.deepEqual(["a", "b", "c", "d"].map((x) => chatAt("n", id(x), only(...past, ...list("a list after it"))).k), ["ordinary", "ordinary", "ordinary", "ordinary"]);
  assert.equal(chatAt("n", id("a"), only(...list("a list after it"), { id: id("a"), origin: "vscode2" })).k, "unknown", "rows that differ");
  assert.equal(chatAt("n", id("a"), only(...list("a list after it"), { id: id("a"), origin: "device-run:x" })).k, "hosted");
  const [adopted, , telegram, copied] = list("a list after it"), device = (rows()[0] as unknown as { device: object }).device;
  for (const row of [adopted!, telegram!]) {
    const { device: _d, ...noDevice } = row, { team: _t, ...noTeam } = row, { origin: _o, ...noOrigin } = row;
    const odd = { "a run's details": { ...row, device }, "the same as text": { ...row, device: JSON.stringify(device) }, "a teammate's details": { ...row, team: { from: "Sam" } }, "device not said": noDevice, "team not said": noTeam, "origin not said": noOrigin, "device odd": { ...row, device: 0 }, "a copy's field": { ...row, mirror: { node: "x", origin: "dashboard" } } };
    for (const [why, r] of Object.entries(odd)) assert.equal(chatKind(r), "unknown", why);
  }
  for (const origin of ["Bridge", "bridge ", "bridge:x", "bridged", ""]) assert.equal(chatKind({ ...adopted!, origin }), "unknown", origin);
  assert.equal(chatKind({ ...copied!, mirror: undefined }), "unknown");
  assert.equal(chatKind({ ...copied!, mirror: { node: "x", origin: "device-run:a" } }), "hosted");
  assert.equal(chatKind({ ...adopted!, origin: "device-run:a", device: null }), "hosted", "a run whose details are gone is still a run");
  // An ordinary-looking row that carries a run gives nothing, whatever its name.
  for (const origin of ["dashboard", "bridge", null]) assert.equal(safeHit(hitOf({ snippet: "PRIVATE" }), only({ id: "c", origin, device, team: null }))!.snippet, UNKNOWN_SNIPPET);
  // One id on three desktops: adopted, a run, and a row that says too little.
  const three: Record<string, unknown[]> = { n: [adopted], m: [{ ...rows()[0]!, id: id("a") }], o: [{ id: id("a"), origin: "bridge" }] }, lists = (n: string) => three[n];
  assert.deepEqual(["n", "m", "o", "p"].map((n) => chatAt(n, id("a"), lists).k), ["ordinary", "hosted", "unknown", "unknown"]);
  const hits = ["n", "m", "o"].map((nodeId) => safeHit(hitOf({ nodeId, chatId: id("a"), snippet: "the basket" }), lists));
  assert.deepEqual(hits.map((h) => h && [h.snippet, h.opens, h.withheld]), [["the basket", true, false], null, [UNKNOWN_SNIPPET, false, true]]);
});

test("D14 an approval's record loses the request, the waiting card loses nothing", () => {
  const { event, card } = said("an approval") as { event: RunEvent[]; card: Card[] }, [ask] = event;
  assert.match(JSON.stringify(ask), /sample@example\.com/, "the desktop keeps the request in it");
  const end: RunEvent = { type: "permission_resolved", request_id: "p1", behavior: "deny" }, bash: RunEvent = { type: "permission", request_id: "p2", tool_name: "Bash", summary: "ls" };
  const stored = { ...ask!, seq: 4, turn_id: "t", at: 9 } as RunEvent, before = JSON.stringify([stored, end, bash]);
  const { events } = withoutRunDetails({ prompt: "mine", sent_by: null }, [stored, end, bash]);
  assert.deepEqual(events[0], { type: "permission", request_id: "p1", seq: 4, turn_id: "t", at: 9, tool_name: RUN_TOOL, summary: "a test on a shared Mac. The request isn't shown here." });
  assert.ok(events[1] === end && events[2] === bash, "its answer and other approvals are the same objects");
  assert.equal(JSON.stringify([stored, end, bash]), before, "what was read isn't changed");
  // An ACP agent's title can go on with the request.
  const acp = withoutRunDetails({ prompt: "", sent_by: null }, [{ type: "permission", request_id: "a", tool_name: "verify: RunOnDevice PRIVATE", summary: "PRIVATE", cmd: { complete: true, digest: "d", reason: "PRIVATE" } }, { type: "tool", id: "x", name: "RunOnDevice(PRIVATE)", summary: "PRIVATE" }]);
  assert.doesNotMatch(JSON.stringify(acp), SECRETS);
  assert.deepEqual(["Bash", "mcp__other__RunOnDevice", "RunOnDevices", null].map(deviceTool), [null, null, null, null]);
  // The card is another object, out of `pending`. It keeps its words, or it wouldn't be the one that was read.
  assert.deepEqual(card[0]!.input, { request: "Log in as sample@example.com and buy one", task: "SH-12" });
  const ref = { chatId: "c", jobId: "j", card: card[0]! } as Parameters<typeof sameCard>[0];
  assert.ok(sameCard(ref, structuredClone(ref)));
  assert.ok(!sameCard(ref, { ...ref, card: { ...card[0]!, summary: "" } }));
});

test("D15 the queue's rows are only read, and an old list is no leave to act", () => {
  const freeze = <T>(x: T): T => { if (x && typeof x === "object") { Object.values(x).forEach(freeze); Object.freeze(x); } return x; };
  const queued = freeze(structuredClone(said("as queue rows"))) as QueueItem[], before = JSON.stringify(queued);
  for (const q of queued) {
    const drawn = withoutReport(q);
    assert.ok(drawn !== q);
    assert.deepEqual([drawn.id, drawn.can, drawn.status, drawn.surface], [q.id, q.can, q.status, q.surface]);
  }
  sentRuns({ nodeId: "n", chatId: "c" }, [], { queue: queued });
  assert.equal(JSON.stringify(queued), before);
  // Days old, the row still says whose chat it is. That is all it says.
  const run = readHosted("n", rows()[0])!, old = contact({ readAt: NOW - 5 * 86400 });
  assert.equal(hostedState(run, old, true, NOW), "last_seen_running");
  assert.equal(sourceWords(old, "Studio", NOW).text, "From Studio's chat list, read 5 days ago.");
  assert.equal(mayShow("n", { ...old, desktop: null }), "not_known", "a list alone gives no right");
  assert.deepEqual(Object.keys(chatAt("n", "c", only(ORDINARY))), ["k"], "no right is in the answer");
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
