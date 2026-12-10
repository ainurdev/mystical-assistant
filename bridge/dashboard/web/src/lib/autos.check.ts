// Run: node --experimental-strip-types src/lib/autos.check.ts  (from web/)
//
// Automations in the dashboard: a trigger says itself in words, round-trips the
// full form's draft, and the pane's ticks, groups, strip and estimates read right.
const mem: Record<string, string> = {};
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; },
};
const A = await import("./autos.ts");
type Auto = import("./autos.ts").Auto;
type Run = import("./autos.ts").Run;

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const eq = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);

eq(A.triggerWords({ kind: "daily", count: 1, start: "09:00", end: "09:00", days: [0, 1, 2, 3, 4] }), "Weekdays at 09:00", "weekdays in words");
eq(A.triggerWords({ kind: "daily", count: 1, start: "02:00", end: "02:00" }), "Daily at 02:00", "every day in words");
eq(A.triggerWords({ kind: "daily", count: 2, start: "09:00", end: "17:00", days: [0, 3] }), "Mon, Thu 2 times, 09:00 to 17:00", "some days, some times");
eq(A.triggerWords({ kind: "timer", every: 360, check: { kind: "command", command: "x" } }), "Every 6 hours, if its check says yes", "a timer with a check");
eq(A.triggerWords({ kind: "telegram", command: "notes" }), "When you send /notes", "a command");

const t = { kind: "timer" as const, every: 120, check: { kind: "script" as const, command: "", script: "s.sh" } };
eq(A.toTrigger(A.withTrigger(A.blank("/p"), t)), t, "a timer round-trips the draft");
const d = { kind: "daily" as const, count: 3, start: "09:00", end: "18:00", days: [5, 6] };
eq(A.toTrigger(A.withTrigger(A.blank("/p"), d)), d, "a times-a-day with its days round-trips");
const p = A.toTrigger(A.withTrigger(A.blank("/p"), { kind: "path", paths: ["src/", "a.md"] }));
eq(p, { kind: "path", paths: ["src/", "a.md"] }, "paths round-trip");
eq(A.toBody({ ...A.blank("/p"), name: "n", prompt: "x", model: "haiku" }).model, "haiku", "the body carries the model");

const parsed = A.fromParsed({ draft: { name: "N", prompt: "P", project: "", mode: "plan", chat: "same", model: "", trigger: null }, unparsed: ["?"], found: [], by: "rules" }, "/here");
ok(parsed.project === "/here" && parsed.kind === "daily" && parsed.mode === "plan", "a sentence with no time keeps the blank's when and the project you came from");

const run = (status: string, extra: Partial<Run> = {}): Run => ({ at: 0, why: "", session_id: "s", status, ...extra });
eq(A.lastTen([run("done"), run("error"), run("done", { asked: true })]), ["none", "none", "none", "none", "none", "none", "none", "ok", "failed", "asked"], "ticks are the newest on the right");
eq(A.lastTen(Array.from({ length: 14 }, () => run("done"))).length, 10, "only ten");

const base: Auto = { id: "a", name: "A", prompt: "", project: "/p", mode: "plan", chat: "new", trigger: { kind: "timer", every: 60, check: { kind: "none" } },
  enabled: true, next_at: 1000 + 3600 * 8, running: false, runs: [], note: "", upcoming: [1000 + 3600, 1000 + 7200, 1000 + 86400 * 2] };
eq(A.groupOf(base), "on", "on");
eq(A.groupOf({ ...base, enabled: false }), "off", "off");
eq(A.groupOf({ ...base, waiting: true, running: true }), "needs", "waiting on you needs you");
eq(A.groupOf({ ...base, runs: [run("error")] }), "needs", "a failed last run needs you");
eq(A.groupOf({ ...base, enabled: false, note: "gone" }), "off", "an off one's note doesn't call you");
eq(A.nextWords(base, 1000), ["in 8h", A.clockWords(1000 + 3600 * 8, 1000)], "next run, relative and the clock");
eq(A.nextWords({ ...base, running: true }, 1000)[0], "running", "running");
eq(A.nextWords({ ...base, next_at: null, trigger: { kind: "telegram", command: "go" } }, 1000)[0], "on /go", "a command has no time");
eq(A.strip([base, { ...base, id: "b", enabled: false }], 1000).map((x) => x.x), [3600 / 86400, 7200 / 86400], "the strip has the next day's runs of the ones that are on");
eq(A.inWords(1000 + 30, 1000), "now", "soon is now");
eq(A.inWords(1000 + 600, 1000), "in 10m", "minutes");

eq(A.typicalTokens([run("done", { tokens: 10 }), run("done"), run("done", { tokens: 30 }), run("done", { tokens: 20 })]), 20, "the middle of what runs used");
eq(A.typicalTokens([run("done")]), null, "none said: unknown, not zero");
eq(A.runsPerDay({ kind: "daily", count: 2, start: "09:00", end: "10:00", days: [0, 1, 2, 3, 4] }), 2 * 5 / 7, "weekdays only, a month's runs follow");
eq(A.tokenWords(12345), "12k", "tokens in words");

const now = new Date(2030, 5, 12, 12).getTime() / 1000;    // a Wednesday
const wk = A.week([run("done", { at: now - 86400 }), run("error", { at: now - 86400 + 60 }), run("done", { at: now }), run("done", { at: now - 86400 * 9 })], now);
eq(wk.map((x) => x.n), [0, 2, 1, 0, 0, 0, 0], "this week's runs by day, Monday first");
eq(wk[1].worst, "failed", "a day shows its worst");

A.putEdit("abc123", { ...A.blank("/p"), name: "x" });
A.putNew({ text: "every day", stage: "ask", d: A.blank("/p"), notes: [] });
eq([...A.dirtyIds()].sort(), ["abc123", "new"], "unsaved edits and a New sentence are dirty");
ok(JSON.parse(mem["hud-auto-drafts"]).edits.abc123.name === "x", "drafts outlive the tab, in localStorage");
A.putEdit("abc123", null);
A.putNew({ text: "", stage: "ask", d: A.blank("/p"), notes: [] });
eq([...A.dirtyIds()], [], "an empty New tab isn't dirty");
