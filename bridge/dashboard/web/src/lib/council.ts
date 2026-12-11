import type { CouncilAccount, CouncilBrief, CouncilFinding, CouncilSeat } from "../api";

/* How the dashboard reads a review run (bridge/council.py brief(); design:
   .mystical/design-drafts/council-tab, A · SCOREBOARD): the GIT tile's tone,
   the chart's columns, the two pass rules and the hero's words, and GIT's
   compact Review section (reviewSplit, reviewLine; spec right-rail-rework,
   "Git ▸ Review"). `round` is the round being read while reviewing, else the
   last one read; `rounds` holds only the rounds that scored. Pure, so
   council.check.ts can pin it.
   The user sees "Review" (2026-12-11, right-rail-rework); the code, the
   endpoints and the prompts the session reads keep "council". */

/** A run that is still going: its reviewers are reading, or the session is fixing. */
export const live = (c: Pick<CouncilBrief, "status">) => c.status === "reviewing" || c.status === "fixing";
const f1 = (n: number) => n.toFixed(1);

/** GIT's rail tile, as COUNCIL's was: the round while a run is on, the score once it passed or stopped. */
export function railTile(c: CouncilBrief | null): { badge?: string; tone?: "ok" | "ask" | "acc"; busy: boolean } {
  if (c && live(c)) return { badge: `R${c.round}`, tone: "acc", busy: true };
  if (c?.status === "passed") return { badge: c.score == null ? undefined : f1(c.score), tone: "ok", busy: false };
  if (c?.status === "stopped") return { badge: c.score == null ? "!" : f1(c.score), tone: "ask", busy: false };
  return { busy: false };
}

/** What the rail tile and its tooltip read off a brief (railTile, hero's pill), plus
 *  the seats and how many findings block the push (GIT's card, blockLine). App keeps
 *  the brief it holds while this stays put, so a poll that changes nothing it shows
 *  (a run's `elapsed` ticking) doesn't re-render App. */
export function tileKey(c: CouncilBrief): string {
  return JSON.stringify([c.status, c.round, c.max_rounds, c.score, c.reason, c.rounds.length,
    Object.entries(c.seats).map(([k, s]) => `${k}:${s.state}`), reviewSplit(c).blocks.length]);
}

/** A column per round the run may use: scored, being read (now), the last of a
 *  passed run (pass) or a stopped one (stall), or with no score (left). Found by
 *  round number: a round stopped before it scored is never kept, and 2 more
 *  rounds go on from the next number, so `rounds` can skip one. */
export function columns(c: CouncilBrief): { n: string; v: number | null; cls: "" | "now" | "pass" | "stall" | "left" }[] {
  const last = c.rounds[c.rounds.length - 1];
  return Array.from({ length: Math.max(c.max_rounds, last?.n ?? 0) }, (_, i) => {
    const r = c.rounds.find((x) => x.n === i + 1);
    return {
      n: `R${i + 1}`,
      v: r?.score ?? null,
      cls: c.status === "reviewing" && i + 1 === c.round ? "now"
        : !r ? "left"
        : r !== last ? ""
        : c.status === "passed" ? "pass" : c.status === "stopped" ? "stall" : "",
    };
  });
}

/** The two pass rules on the last round that scored: the average reaches the
 *  bar, and no must-fix more than half of its reviewers agree on. null before any round has. */
export function rules(c: CouncilBrief): { avg: boolean | null; shared: boolean | null } {
  const last = c.rounds[c.rounds.length - 1];
  if (last?.score == null) return { avg: null, shared: null };
  return { avg: last.score >= c.bar, shared: last.blocking === 0 };
}

/** Under the severity gate (council.py, R2) only an agreed P0/P1 blocks: the bar is not a rule. */
export const sevGate = (c: CouncilBrief) => c.gate === "severity";

/* Reviewers per account (design: .mystical/design-drafts/council-reviewers, B · ROLL
   CALL and B · ON THE BENCH). A reviewer's key is "<agent>:<account>"; its seat
   names it. A run saved before then keys its seats "claude"/"codex" and names none. */

/** An agent's name as the council says it; one not listed keeps its id. */
export const AGENT: Record<string, string> = { claude: "Claude", codex: "Codex", gemini: "Gemini", kimi: "Kimi", opencode: "opencode" };
type Who = { agent: string; label: string };
export const who = (key: string, named?: { agent?: string; label?: string }): Who =>
  ({ agent: named?.agent ?? key.split(":")[0], label: named?.label ?? "" });
export const agentName = (agent: string) => AGENT[agent] ?? agent;
/** "Claude · main"; an agent's own machine login is just "Codex". */
export const reviewerName = (w: Who) => (w.label ? `${agentName(w.agent)} · ${w.label}` : agentName(w.agent));
/** A coin's few letters: the account, else the agent. */
export const coinName = (w: Who) => w.label || agentName(w.agent);
/** Settings' fold head: "Claude main + Codex". */
export const benchNames = (keys: string[], rows: CouncilAccount[] = []) =>
  keys.map((k) => { const w = who(k, rows.find((r) => r.key === k)); return w.label ? `${agentName(w.agent)} ${w.label}` : agentName(w.agent); })
    .join(" + ") || "no reviewers";

/** bridge/council.py blocking(): more than half of those that answered flag it. */
export const agreed = (f: Pick<CouncilFinding, "by">, ran: string[]) => 2 * f.by.filter((k) => ran.includes(k)).length > ran.length;
/** Who answered a round (the last that scored by default): its `ran`, else the seats that finished. */
export function answered(c: CouncilBrief, r = c.rounds[c.rounds.length - 1]): string[] {
  return r?.ran ?? Object.keys(c.seats).filter((k) => c.seats[k].state === "done");
}
/** The roll call's reviewers: an old run's switched-off seat was never one. */
export const reviewers = (c: CouncilBrief) => Object.entries(c.seats).filter(([, s]) => s.state !== "off");
const OLD_OUT: Record<string, string> = { "sign-in": "not signed in", "not-allowed": "not allowed here" };
const satOut = (s: CouncilSeat) => (s.state === "out" ? s.error || "sat out" : OLD_OUT[s.state] ?? null);

/** The line under the roll call: only who sat out or didn't answer, and why; else a count. */
export function rollWhy(c: CouncilBrief): { odd: { name: string; text: string }[]; note: string } {
  const seats = reviewers(c);
  const odd = seats.flatMap(([k, s]) => {
    const out = satOut(s);
    const text = out ? `sat out: ${out}` : s.state === "error" ? `didn't answer: ${(s.error || "error").split("\n")[0]}` : "";
    return text ? [{ name: reviewerName(who(k, s)), text }] : [];
  });
  const n = seats.length;
  const note = odd.length ? ""
    : n === 0 ? "No reviewer is on · add one in Settings ▸ Review"
    : n === 1 ? "1 reviewer · add more in Settings ▸ Review"
    : seats.some(([, s]) => s.state === "running") ? `${n} reviewers reading`
    : seats.every(([, s]) => s.state === "done") ? `${n} reviewers · all answered`
    : `${n} reviewers ready`;
  return { odd, note };
}

/** One coin: its look, and what sits under its mark (a score, a spinner, ! or –). */
export function coin(s: CouncilSeat, passed: boolean): { cls: "" | "busy" | "ok" | "err" | "off"; mid: string } {
  if (s.state === "running") return { cls: "busy", mid: "spin" };
  if (s.state === "done" && s.score != null) return { cls: passed ? "ok" : "", mid: s.score.toFixed(1) };
  if (s.state === "error") return { cls: "err", mid: "!" };
  return { cls: satOut(s) ? "off" : "", mid: "–" };
}

/** The hero's pill and its two lines, in the mockups' words. */
export function hero(c: CouncilBrief): { pill: string; tone: "dim" | "acc" | "ok" | "ask"; l1: string; l2: string } {
  const bar = f1(c.bar);
  const scored = c.rounds.filter((r) => r.score != null) as { n: number; score: number }[];
  const sev = sevGate(c);
  if (live(c)) {
    const gap = c.score == null ? 0 : c.bar - c.score;
    const left = c.rounds[c.rounds.length - 1]?.blocking ?? 0;
    return {
      pill: `ROUND ${c.round} OF ${c.max_rounds}`, tone: "acc",
      l1: c.status === "fixing" ? "Fixing the findings" : c.phase === "refuting" ? "Refuting the findings"
        : c.round > 1 ? "Reviewing the fixes" : "Reviewing the work",
      l2: sev ? `needs no P0/P1${left ? ` · ${left} left` : ""}` : `needs ${bar}${gap > 0 ? ` · ${f1(gap)} to go` : ""}`,
    };
  }
  if (c.status === "passed") {
    const n = c.rounds.length;
    return {
      pill: `PASSED IN ${n} ROUND${n === 1 ? "" : "S"}`, tone: "ok", l1: "Ready for origin",
      l2: `${scored.map((r) => f1(r.score)).join(" → ")} · ${Math.max(1, Math.round(c.elapsed / 60))} min`,
    };
  }
  if (c.status === "stopped") {
    const best = scored.reduce<{ n: number; score: number } | null>((b, r) => (b && b.score >= r.score ? b : r), null);
    // council.py's stall reason, in the mockup's shorter words (the line holds ~22 characters)
    const why = c.reason.replace(/^round (\d+) didn't raise the score$/, "no gain in round $1");
    return {
      pill: "STOPPED · NEEDS YOU", tone: "ask",
      l1: why ? why[0].toUpperCase() + why.slice(1) : "Stopped",
      l2: sev ? `${c.rounds[c.rounds.length - 1]?.blocking ?? 0} P0/P1 left` : best ? `best ${f1(best.score)} in round ${best.n} · bar ${bar}` : `bar ${bar}`,
    };
  }
  return { pill: "NOT REVIEWED", tone: "dim", l1: "Ready when you are", l2: `${sev ? "blocks on P0/P1" : `bar ${bar}`} · ${c.max_rounds} rounds` };
}

/** GIT's Review section: what's still to fix in the run, split as the push sees it.
 *  Blocks: the agreed must-fixes (council.py ledger's `blocking`), which hold a pass
 *  back. Advice: the rest. A finding you sided with the session on is neither. */
export function reviewSplit(c: Pick<CouncilBrief, "to_fix"> | null): { blocks: CouncilFinding[]; advice: CouncilFinding[] } {
  const open = (c?.to_fix ?? []).filter((f) => !f.dismissed);
  return { blocks: open.filter((f) => f.blocking), advice: open.filter((f) => !f.blocking) };
}

/** The push card's one warning line, or "" when no finding blocks the push. */
export function blockLine(c: Pick<CouncilBrief, "to_fix" | "status"> | null): string {
  if (!c || c.status === "idle" || c.status === "passed") return "";
  const n = reviewSplit(c).blocks.length;
  return n ? `Review: ${n} finding${n === 1 ? " blocks" : "s block"} this push` : "";
}

/** One finding as the session reads it (council.py _line): what Send and Send all write. */
export const findingLine = (n: number, f: CouncilFinding, ran: number) =>
  `${n}. ${f.sev.toUpperCase()} · ${f.line == null ? f.file : `${f.file}:${f.line}`} · ${f.by.length} of ${ran} · ${f.title}`;
/** Findings as one advice prompt (parseCouncilPrompt stamps it). */
export const advicePrompt = (fs: CouncilFinding[], ran: number) =>
  ["[council advice]", ...fs.map((f, i) => findingLine(i + 1, f, ran))].join("\n");

/** The not-run line: who reads, what they do, and the bar. */
export function reviewLine(c: CouncilBrief): string {
  const names = reviewers(c).map(([k, s]) => reviewerName(who(k, s)));
  const lead = names.length === 0 ? "Your reviewers" : names.length === 1 ? names[0]
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${lead} read${names.length === 1 ? "s" : ""} this branch's diff and score${names.length === 1 ? "s" : ""} it; `
    + `the session fixes what they find, up to ${c.max_rounds} rounds, until it clears ${f1(c.bar)}.`;
}

/** The three prompts bridge/council.py writes into the session, so the chat can
 *  stamp them instead of drawing them as yours: a round's fix prompt, a finding
 *  you asked to have fixed, and the advice list. null for anything else. */
export type CouncilPrompt =
  | { round: number; max: number; score: number; bar: number; body: string }
  | { round: number; max: number; fix: true; body: string }
  | { advice: true; body: string };
export function parseCouncilPrompt(text: string): CouncilPrompt | null {
  let m = /^\[council (\d+)\/(\d+)\] ([\d.]+) of ([\d.]+)\n([\s\S]+)/.exec(text);
  if (m) return { round: +m[1], max: +m[2], score: +m[3], bar: +m[4], body: m[5] };
  m = /^\[council (\d+)\/(\d+)\] the user wants this fixed\n([\s\S]+)/.exec(text);
  if (m) return { round: +m[1], max: +m[2], fix: true, body: m[3] };
  m = /^\[council advice\]\n([\s\S]+)/.exec(text);
  return m ? { advice: true, body: m[1] } : null;
}

/** A council prompt's findings by severity, from its numbered lines (council.py
 *  _line, "1. MUST · git.py:584 · 2 of 3 · …"): "1 must · 3 should". A round's
 *  folded stamp says this rather than its fix prompt's opening sentence, which
 *  is the same every round. "" when no line reads as a finding. */
export function sevCount(body: string): string {
  return (["MUST", "SHOULD", "NIT"] as const)
    .map((s) => [s, (body.match(new RegExp(`^\\d+\\. ${s} · `, "gm")) ?? []).length] as const)
    .filter(([, n]) => n).map(([s, n]) => `${n} ${s.toLowerCase()}`).join(" · ");
}
