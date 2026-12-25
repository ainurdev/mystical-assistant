/**
 * One project's next steps on one desktop: the list behind the dashboard's "Next up" (bridge/nextup.py).
 *
 * The desktop has two reads under one route. Without a project, `GET next` answers with every project
 * it looked at, ranked together. This file never asks that: a project is always named, and only one that
 * desktop lists right now. A suggestion counts only when the folder it names is that project's own.
 *
 * Reading costs nothing: the desktop reads one file. Nothing here reads by itself, on a timer or again.
 *
 * It writes nothing. `POST next` runs a paid agent, and at 89bc66d1 no request can say which checkout it is
 * meant for: the desktop takes any folder with a repository, listed or not, uses a larger repository round a
 * project that lost its own, and starts later than it answers. So a new look is started on the desktop.
 *
 * A suggestion starts nothing here. `reviewStart` and `confirmStart` end in words and a checkout, for the
 * New chat sheet, where a person sends them. The desktop's own Start makes the chat and sends at once.
 *
 * The words come from an agent, an issue anybody may have written, or an old prompt. They are text and
 * nothing else, stay in memory with the screen that shows them, and are never stored or logged.
 *
 * `next/dismiss` isn't used. It names a suggestion by its place in the list, so after another look the
 * same id hides a different one, nothing brings it back, and no screen of the desktop offers it.
 */
import { problemOf, type ErrorBody, type NodeLink, type Problem, type RefusalWhy } from "../node/index.ts";

export type StepsProblem =
  | Problem
  /** That desktop hasn't got this. */
  | { kind: "unavailable"; message: string }
  /** Its owner has Next up switched off. */
  | { kind: "off"; message: string }
  /** What was on screen isn't what is there now. Nothing was sent. */
  | { kind: "stale"; message: string }
  /** It can only be done on the desktop. Nothing was sent. */
  | { kind: "desk"; message: string };
export type StepsResult<T> = { ok: true; value: T } | { ok: false; problem: StepsProblem };

/** What is used of shared/projects' ProjectsClient, which fits as it is. */
export interface Tree { nodeId: string; project: string; path: string; branch: string | null; main: boolean; usable: boolean }
type Got<T> = { ok: true; value: T } | { ok: false; problem: { kind: string; message?: string } };
export interface Grounds<C extends Tree = Tree> {
  readonly nodeId: string;
  projects(): Promise<Got<{ projects: { key: string; name: string; path: string; hidden: boolean }[] }>>;
  checkouts(project: string): Promise<Got<{ repo: boolean; checkouts: C[] }>>;
}

export interface Step {
  id: string; title: string; why: string; effort: "small" | "medium" | "large"; evidence: string;
  /** The branch its folder was on then. "": none. */
  branch: string;
  /** The words the desktop would send, as it wrote them. */
  prompt: string;
}
export interface Board {
  nodeId: string; project: string; name: string; path: string; hidden: boolean;
  /** False: switched off there. Then there are no steps, also when the desktop still has some. */
  on: boolean;
  /** The desktop looks now, whoever asked. */
  refreshing: boolean;
  /** When the list was made, by that desktop's clock in seconds. Null: never. */
  generated: number | null;
  steps: Step[];
  /** Sent along and not shown: unreadable, or about another folder. */
  left: number;
}
export interface StartReview<C extends Tree = Tree> { board: Board; step: Step; checkout: C; words: string }

export interface NextSteps<C extends Tree = Tree> {
  readonly nodeId: string;
  /** Needs admin, as everything here. */
  board(project: string): Promise<StepsResult<Board>>;
  /** Reads again, and says what a chat would be told and where. */
  reviewStart(seen: Board, step: Step): Promise<StepsResult<StartReview<C>>>;
  /** The same review once more, from the desktop as it is now, or why it doesn't stand. Sends nothing. */
  confirmStart(review: StartReview<C>): Promise<StepsResult<StartReview<C>>>;
}

/** Longer than this it is no prompt of nextup.py's `to_prompt`. */
const WORDS_MAX = 4000;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const no = (problem: StepsProblem): { ok: false; problem: StepsProblem } => ({ ok: false, problem });
const stale = (message: string) => no({ kind: "stale", message });
const desk = (message: string) => no({ kind: "desk", message });

/** Characters that draw nothing, or draw the ones round them in another order. Joiners stay: Persian needs them. */
const UNSEEN = /[\p{Cc}\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu;
/** One line to draw. */
export const plain = (s: string, max = 300): string => { const t = s.replace(UNSEEN, " ").replace(/\s+/g, " ").trim(), all = [...t]; return all.length > max ? `${all.slice(0, max).join("")}…` : t; };

function refusal(status: number, body: unknown): StepsProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = typeof b.error === "string" && b.error ? b.error : `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "unavailable", message: "this desktop doesn't have that" };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: "desktop", message };
}

/** Null: it isn't one, or it is about another folder. */
function stepOf(x: unknown, folder: string): Step | null {
  if (!isObject(x) || x.cwd !== folder) return null;
  const { id, title, why, effort, evidence, branch, prompt } = x;
  if (typeof id !== "string" || !id || typeof title !== "string" || !plain(title) || typeof prompt !== "string") return null;
  return { id, title, why: typeof why === "string" ? why : "", effort: effort === "small" || effort === "large" ? effort : "medium",
    evidence: typeof evidence === "string" ? evidence : "", branch: typeof branch === "string" ? branch : "", prompt };
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export function createNextSteps<C extends Tree>(link: NodeLink, grounds: Grounds<C>): NextSteps<C> {
  const { nodeId } = grounds;

  /** Every request of this file. It can only read. */
  async function ask(path: string): Promise<StepsResult<Record<string, unknown>>> {
    let got;
    try { got = await link.request({ nodeId, method: "GET", path: `/node/api/${path}` }); } catch (e) { return no(problemOf(e, false)); }
    if (got.status !== 200) return no(refusal(got.status, got.body));
    const b = got.body;
    if (!isObject(b) || !Array.isArray(b.items) || typeof b.enabled !== "boolean" || typeof b.refreshing !== "boolean") return no({ kind: "desktop", message: "an answer this app can't read" });
    return { ok: true, value: b };
  }

  async function board(project: string): Promise<StepsResult<Board>> {
    // "" is every project at once to the desktop.
    if (!project.startsWith("/")) return no({ kind: "invalid", message: "not a project" });
    const list = await grounds.projects();
    if (!list.ok) return no(list.problem as StepsProblem);
    const at = list.value.projects.filter((p) => p.key === project), here = at.length === 1 ? at[0]! : null;
    if (!here) return no({ kind: "not_found", message: "that project isn't there" });
    let q; try { q = encodeURIComponent(project); } catch { return no({ kind: "invalid", message: "that name can't be sent" }); }
    const got = await ask(`next?project=${q}&kind=next`);
    if (!got.ok) return got;
    const { items, enabled, refreshing, generated: g } = got.value as { items: unknown[]; enabled: boolean; refreshing: boolean; generated?: unknown };
    const generated = typeof g === "number" && Number.isFinite(g) && g > 0 ? g : null, steps: Step[] = [], ids = new Set<string>();
    if (enabled) for (const x of items) { const s = stepOf(x, here.path); if (s && !ids.has(s.id)) { ids.add(s.id); steps.push(s); } }
    return { ok: true, value: { nodeId, project, name: here.name, path: here.path, hidden: here.hidden, on: enabled, refreshing, generated, steps, left: enabled ? items.length - steps.length : 0 } };
  }

  /** The board as it is now, when it may be used, and the project's own folder. */
  async function again(seen: Board): Promise<StepsResult<{ board: Board; main: C }>> {
    if (seen.nodeId !== nodeId) return no({ kind: "invalid", message: "that list is another desktop's" });
    const got = await board(seen.project);
    if (!got.ok) return got;
    if (!got.value.on) return no({ kind: "off", message: "Next up is switched off there" });
    if (got.value.path !== seen.path) return stale("This project's folder is another one now.");
    const trees = await grounds.checkouts(seen.project);
    if (!trees.ok) return no(trees.problem as StepsProblem);
    const main = trees.value.checkouts.find((c) => c.main);
    if (!trees.value.repo || !main) return desk("This project has no git repository, so the desktop finds no next steps in it.");
    if (main.nodeId !== nodeId || main.project !== seen.project || main.path !== got.value.path) return desk("This project isn't a main checkout. Its suggestions can only be used on the desktop.");
    return { ok: true, value: { board: got.value, main } };
  }

  async function reviewStart(seen: Board, step: Step): Promise<StepsResult<StartReview<C>>> {
    const got = await again(seen);
    if (!got.ok) return got;
    const { board: now, main } = got.value, there = now.steps.find((s) => s.id === step.id), words = step.prompt.trim();
    if (!there || !same(there, step)) return stale("This suggestion changed or is gone. Read the list again.");
    if (now.hidden) return desk("This project is hidden on the desktop. Start it there.");
    if (!main.usable) return desk("The desktop lets no phone work in this project's folder. Start it there.");
    // A command of the agent's rather than words, or words that aren't what they look like.
    if (!words || words.length > WORDS_MAX || /^[/!]/.test(words) || words.replace(/[\n\t]/g, "").search(UNSEEN) >= 0) return desk("The words of this suggestion can't be shown safely here. Read and start it on the desktop.");
    if ((main.branch ?? "") !== step.branch) return stale(`The project's folder is on ${main.branch ?? "no branch"} now. This was suggested for ${step.branch || "no branch"}.`);
    return { ok: true, value: { board: now, step: there, checkout: main, words } };
  }

  return {
    nodeId, board, reviewStart,
    async confirmStart(r) {
      const got = await reviewStart(r.board, r.step);
      return got.ok && got.value.words !== r.words ? stale("This suggestion changed. Read it again.") : got;
    },
  };
}
