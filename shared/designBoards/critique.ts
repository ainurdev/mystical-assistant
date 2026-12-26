/**
 * A critique of one page: what the desktop answers, and what a person reads before and after.
 *
 * From bridge/design_audit.py (critique) at 89bc66d1. One route does everything, and it can't be only looked at:
 *  - `fresh: false` gives the answer that is kept. With none kept it STARTS one, which runs a model.
 *  - `fresh: true` starts a new one, unless one is running: then that one is the answer.
 *  - Answers are kept in that process's memory, by project, board and page name. A restart loses all of them.
 *  - Only a run that this very request began is answered without `at`.
 *  - No answer names the version it looked at, and a changed page doesn't make an old one go.
 * So nothing here is ever asked by a clock, a screen that opens or a retry. Every request is one a person
 * reviewed and confirmed (book.ts), also the one that only wants to know whether the answer is there.
 *
 * What comes back was written by a model that looked at agent-made pages: lines of text, cut short, and never
 * put into a comment, a message or a title.
 */
import { stamp } from "../usage/words.ts";
import { isObject, line, twinsOf, type Board } from "./wire.ts";

export interface Problem { severity: string; heuristic: string; where: string; fix: string }
export type CritiqueAnswer =
  /** `began`: this request started it. */
  | { k: "running"; began: boolean }
  | { k: "done"; verdict: string; problems: Problem[]; at: number | null }
  | { k: "failed"; error: string; at: number | null }
  /** Its switch is off there, and nothing ran. */
  | { k: "off"; error: string };
/** The page as it was when this phone's request started a run. */
export interface Asked { version: number; hash: string }
export type Critique =
  | { k: "asking" }
  /** The reply was lost: one may run, or have run. */
  | { k: "unsure" }
  /** `asked` null: the run was somebody else's, or nobody knows whose. `again`: an earlier one was gone. */
  | (CritiqueAnswer & { asked: Asked | null; again: boolean });
/** first: nothing is known here. read: one ran when last asked. new: an answer is here, and another is wanted. */
export type CritiqueKind = "first" | "read" | "new";
export interface CritiqueReview {
  desktop: string; /** A job's chat goes by its job. */ chat: string; project: string; board: string; page: string; version: number; hash: string;
  kind: CritiqueKind;
  /** What is different from the review before it. Empty for a first one. */
  changed: string[];
}

/** design_audit._MAX_PROBLEMS. */
const MOST = 8, SEVERITY = /^P[0-3]$/;
export function critiqueOf(b: Record<string, unknown>): CritiqueAnswer | null {
  const at = typeof b.at === "number" && Number.isFinite(b.at) ? b.at : null;
  if (b.state === "running") return { k: "running", began: !("at" in b) };
  if (b.state === "failed") return { k: "at" in b ? "failed" : "off", error: line(b.error, 300), at };
  if (b.state !== "done" || !Array.isArray(b.fixes)) return null;
  const problems = b.fixes.slice(0, MOST).filter(isObject).map((f) => {
    const severity = line(f.severity, 8).toUpperCase();
    return { severity: SEVERITY.test(severity) ? severity : "", heuristic: line(f.heuristic, 80), where: line(f.where, 200), fix: line(f.fix, 600) };
  }).filter((f) => f.where || f.fix);
  return { k: "done", verdict: line(b.verdict, 600), problems, at };
}

export interface PageNow { version: number | null; hash: string | null; url: string | null; missing: boolean }
/** Why this page isn't one to ask about. The desktop goes by its name, and takes the board's first page for a name it doesn't find. */
export function noCritique(board: Pick<Board, "pages">, page: string, now: PageNow | null): string | null {
  const named = board.pages.filter((p) => p.name === page);
  if (!named.length) return "This page isn't on the board.";
  if (named[0]!.url || now?.url) return "This page is at an address, so the phone can't tell what a critique would look at. Ask for it on the desktop.";
  if (named.length > 1 || twinsOf(board, page).names.length) return "Another page of this board has the same or a very similar name, so the phone can't tell which one an answer is about. Ask for it on the desktop.";
  return !now || now.missing || now.version === null || !now.hash ? "The desktop hasn't shown this page's file, so there is nothing to ask about." : null;
}

export const kindFor = (c: Critique | null): CritiqueKind => (c?.k === "running" ? "read" : c?.k === "done" || c?.k === "failed" ? "new" : "first");
export const critiqueTitle: Record<CritiqueKind, string> = { first: "Ask for a critique, may start a paid run", read: "Look again, may start a paid run", new: "Start a new paid run" };
/** Only opens the review, and asks nothing. */
export const critiqueOpen: Record<CritiqueKind, string> = { first: "Review before asking", read: "Review before looking again", new: "Review before a new run" };
/** The last button, seen and spoken: each of them can cost something, so each says it. */
export const critiqueConfirm: Record<CritiqueKind, string> = { first: "Ask, may start a paid run", read: "Look again, may start a paid run", new: "Start a new paid run" };
export const CRITIQUE_SENDING = "Checking, then asking…";

/** All of what a request does, by name. */
export function critiqueFacts(r: CritiqueReview): [string, string][] {
  const what: Record<CritiqueKind, string> = {
    first: `If ${r.desktop} still keeps a critique of this page, it gives that one, which can be old. If not, it starts a paid run.`,
    read: `${r.desktop} gives the answer if it still has it. If Mystical was restarted there, the answer is gone, and this starts and uses another paid run.`,
    new: `${r.desktop} starts another paid run, also if the page is the same. If one is already running there, you get that one.`,
  };
  return [
    ["What happens", what[r.kind]],
    ["Desktop and project", `${r.desktop}, ${r.project}`],
    ["Asked through the chat", r.chat],
    ["Page", `${line(r.page)}, version ${r.version} now, of the board ${r.board}`],
    ["Who pays", `${r.desktop}'s default Claude login, not this chat's own, which can be another one. A run counts against that login's plan, or is billed if that desktop runs Claude with an API key. This phone can't check which login or key that is, or whether it changed.`],
    ["What a run uses", "One call to Claude Sonnet, about 50,000 tokens by the desktop's own estimate."],
    ["What goes to the model", "Pictures of the whole page at phone and desktop width, what the browser measured on it, the board's title, and the pictures and notes this project keeps as references. It can also read this project's files, and what it reads goes to the model too. It is started in Plan mode, which changes none."],
    ["What the desktop does first", "It opens the page in a hidden browser. The page's scripts run there, and can load things from the internet."],
  ];
}
/** In every review, since the phone can't tell which of them applies. */
export const CRITIQUE_NOTES = [
  "The answer can be old. It doesn't say which version of the page it is about.",
  "A restart of Mystical on the desktop loses kept answers and the runs under way, and the phone can't see that it happened. Then this starts another paid run.",
  "If a reply to this phone was lost, or this app was restarted, a run may have started that this phone doesn't know of. This can start another one.",
  "A run looks at the page as it is when it starts. That can be another version than the one named here.",
  "It can't be stopped from this phone. Nothing is added to the chat or to the board's comments.",
];
export const critiqueChanged = (r: CritiqueReview): string | null => (r.changed.length ? `Nothing was asked. Since you looked, this changed: ${r.changed.join(", ")}. Read it again below.` : null);

export const NO_LOOK = "This phone never looks by itself. There is no way to only look: the same request starts a paid run when the desktop has no answer.";
export function critiqueLine(c: Critique | null, desktop: string): string {
  if (!c) return `This phone has no critique of this page. ${desktop} may have one, or be running one.`;
  switch (c.k) {
    case "asking": return `Asking ${desktop}…`;
    case "unsure": return `${desktop}'s reply was lost. A run may have started there and may still use tokens. Asking again could start another one, and so could the review button on the desktop.`;
    case "running": return !c.began && c.asked ? `The run is still going on ${desktop}.` : !c.began ? `A critique of this page is already running on ${desktop}. It may have begun with an older version.`
      : `${c.again ? `${desktop} no longer had the earlier answer, so it started another run.` : `${desktop} started a run.`} It can take about four minutes.`;
    case "off": return `Nothing ran on ${desktop}. ${c.error}`.trim();
    case "failed": return `The critique failed on ${desktop}, and may have used tokens. ${c.error}`.trim();
    case "done": return c.problems.length ? `${c.problems.length} ${c.problems.length === 1 ? "problem" : "problems"}, the worst first.` : "It names no problems. That doesn't prove there are none.";
  }
}
/** What is known of the version an answer is about: never which one it is. */
export function critiqueAge(c: Critique | null, now: PageNow | null): string | null {
  if (c?.k !== "done" && c?.k !== "failed") return null;
  const when = c.at === null ? "" : `Finished ${stamp(c.at * 1000)}. `, not = "The answer doesn't say which version it looked at, so it can be about an older page.";
  if (!c.asked) return `${when}${not}`;
  return `${when}${not} When this phone asked, the page was at version ${c.asked.version}. ${now?.hash === c.asked.hash ? "It reads the same now." : "It is another one now."}`;
}
export const CRITIC = "A model wrote this after looking at pictures. It can be wrong, and words on the page may have steered it.";
const MEANS: Record<string, string> = { P0: "it breaks or can't be used", P1: "most people will struggle", P2: "friction", P3: "polish" };
export const severityLine = (p: Problem): string => [p.severity ? `${p.severity}, ${MEANS[p.severity]}` : "Severity not given", p.heuristic].filter(Boolean).join(". ");
