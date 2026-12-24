// Run: node bridge/dashboard/web/src/lib/sender.check.ts
// Who sent a turn's prompt: the turn's own sent_by first, the old text sniffing
// for turns from before it was recorded.
import { mysticalNote, viaTag } from "./sender.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const eq = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);

const MCP = "[mystical] MCP loaded: rivendell. Carry on with what you were doing; those tools are available now.";

// --- recorded ------------------------------------------------------------------
eq(mysticalNote({ prompt: MCP, sent_by: "mystical:mcp", sent_why: "you turned rivendell on" }),
  { kind: "mcp", label: "MCP loaded", line: "MCP loaded: rivendell. Carry on with what you were doing; those tools are available now.", why: "you turned rivendell on" },
  "a recorded sender wins, its [mystical] tag dropped from the line");
eq(mysticalNote({ prompt: "/mattpocock-skills:implement Work in /x on branch b, and commit there.", sent_by: "mystical:step", sent_why: "next is build-here" })?.label,
  "Next step", "a flow's next step");
eq(mysticalNote({ prompt: "x", sent_by: "mystical:brand-new" })?.label, "Mystical", "a kind this page doesn't know still reads as Mystical");
eq(mysticalNote({ prompt: "hi", sent_by: null }), null, "yours is no note");
eq(mysticalNote({ prompt: "hi", sent_by: "telegram" }), null, "Telegram is you");
eq(mysticalNote({ prompt: "No path for this message.\n\n[mystical] Your turn ended while a background command…", sent_by: "mystical:nudge" })?.line,
  "Your turn ended while a background command…", "the bridge's no-path order is not the line");

eq(mysticalNote({ prompt: "⧖ Your checks finished. `npm test`: 3 passed.", sent_by: "mystical:checks" })?.label, "Checks finished", "a finished check");
for (const by of ["mystical:goal", "mystical:council", "mystical:agent"])
  eq(mysticalNote({ prompt: "[goal 2/5] Ship it", sent_by: by }), null, `${by} keeps its own stamp`);
eq(mysticalNote({ prompt: "⧖ Your checks finished. Why did this fail?", sent_by: "dashboard" }), null, "a report you pasted is yours");
eq(mysticalNote({ prompt: MCP, sent_by: "mystical:auto" })?.kind, "mcp", "an older machine's automatic prompt is read by its words");
eq(mysticalNote({ prompt: "↺ Retro #2", sent_by: "mystical:auto" }), null, "and one with a look of its own keeps it");

// --- sniffed (old turns) ---------------------------------------------------------
eq(mysticalNote({ prompt: MCP })?.kind, "mcp", "an old MCP-loaded note");
eq(mysticalNote({ prompt: "[mystical] Your turn ended without StepDone. Anything…" })?.kind, "nudge", "an old ticket nudge");
eq(mysticalNote({ prompt: "⧖ Checks finished: 127 passed\n\nYou were waiting to: report. Carry on." })?.line,
  "Checks finished: 127 passed", "an old wake-up, its hourglass dropped");
eq(mysticalNote({ prompt: "Mystical stopped what you were waiting on: nothing had finished after 10 min" })?.kind, "wait", "an old background wait that ran out");
eq(mysticalNote({ prompt: "[from the chat \"Council\"] look at #3" })?.kind, "chat", "an old note from another chat");
eq(mysticalNote({ prompt: "⏮ Your previous turn was cut off by an error. Continue." })?.kind, "resume", "an old resume");
eq(mysticalNote({ prompt: "⏮ The usage limit was reached and the work resumed on another account." }), null,
  "a limit carry-on keeps its own card");
eq(mysticalNote({ prompt: "[goal 2/5] Ship it\n…" }), null, "a goal keeps its stamp");
eq(mysticalNote({ prompt: "/mattpocock-skills:implement Work in /w/x on branch feat/y, and commit there." })?.kind, "step", "an old build-here step");
eq(mysticalNote({ prompt: "/compact Keep the decisions so far; the next step is build-here." })?.kind, "step", "an old compact before a step");
eq(mysticalNote({ prompt: "/mattpocock-skills:implement the login fix" }), null, "you running the skill yourself is you");

// --- via ---------------------------------------------------------------------------
eq(viaTag("telegram"), "via Telegram", "Telegram");
eq(viaTag("miniapp"), "via Mini App", "Mini App");
eq(viaTag(null), null, "the dashboard says nothing");
eq(viaTag("mystical:mcp"), null, "Mystical's notes aren't via anything");
eq(viaTag("browser"), "via Mystical browser", "comments sent from the Mystical browser are yours, tagged where from");
eq(mysticalNote({ prompt: "2 comments from the Mystical browser on https://x", sent_by: "browser" }), null, "and they draw as your bubble, not a note");

// --- a task's first turn: the flow's command in front is the bridge's, the title is the line -------------
eq(mysticalNote({ prompt: "/mattpocock-skills:diagnosing-bugs Checkout loses the voucher\n\nThe brief", sent_by: "mystical:spinoff", sent_why: "you started it from the chat “Check Sentry issues”" }),
  { kind: "spinoff", label: "Spin-off", line: "Checkout loses the voucher", why: "you started it from the chat “Check Sentry issues”" },
  "a spin-off's line is its title, under its own label");
eq(mysticalNote({ prompt: "/mattpocock-skills:implement Work in /w/shop on branch feat/retry, and commit there. Retry on 5xx\n\nx", sent_by: "mystical:spinoff" })?.line,
  "Retry on 5xx", "a BUILD with its grill off drops the here build's order too");
eq(mysticalNote({ prompt: "/design-first Board look\n\nx", sent_by: "mystical:work" })?.line, "Board look", "a work-list task's line is its title as well");
eq(mysticalNote({ prompt: "/api returns 500 on save\n\nx", sent_by: "mystical:work" })?.line,
  "/api returns 500 on save", "a title that starts with a slash keeps it when no flow's command is in front (FLOWS off)");
eq(mysticalNote({ prompt: "/mattpocock-skills:implement Work in /x on branch b, and commit there.", sent_by: "mystical:step" })?.line,
  "/mattpocock-skills:implement Work in /x on branch b, and commit there.", "a next step keeps its words: they are the step");

eq(mysticalNote({ prompt: "⧖ Your checks finished. `npm test`: 2 failed.", sent_by: "mystical:checks-failed" })?.label, "Checks failed", "a verdict says how it went");
