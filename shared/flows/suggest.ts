/**
 * Which /command fits a few words, asked of a desktop only when a person says so.
 *
 * `POST route` there is rules and no model (bridge/route.py at 89bc66d1): it starts, stores and logs
 * nothing. The desktop's own box asks it after every pause in typing, with the chat's last prompts.
 * This never does. A person writes a few words for this alone, reads exactly what goes and where, and
 * says yes. Then those words and the project's key leave, once. What comes back is only shown.
 *
 * So the answer can differ from the desktop's box, which knows what was said before. And "nothing"
 * has no reason with it: no rule fitted, the commands aren't installed, or the rules failed.
 */
import type { Board, FlowProblem } from "./ask.ts";
import type { FlowsClient } from "./client.ts";
import type { ChatBrief } from "./wire.ts";

/** A few words, not a message. The desktop sets no limit of its own. */
export const SUGGEST_MAX = 500;

/** What a person says yes to: all that leaves is `text` and `project`. */
export interface SuggestReview { readonly nodeId: string; readonly desktop: string; readonly chatId: string; readonly project: string; readonly text: string }
/** Words to look at. Nothing in the app takes them for a command. */
export interface Suggestion { command: string; about: string; why: string; others: { command: string; why: string }[] }

/** Why that chat can't be asked for, or null. */
export function suggestBlock(c: Pick<ChatBrief, "agent" | "node" | "mirror">): string | null {
  if (c.node || c.mirror) return "This chat's turns run on another machine. Ask there.";
  return c.agent === "claude" ? null : "These commands are Claude's. This chat runs another agent.";
}
/** Made of what is on screen. It asks nobody. */
export function suggestReview(b: Board, words: string): { ok: true; value: SuggestReview } | { ok: false; why: string } {
  const text = words.trim(), no = (why: string) => ({ ok: false as const, why }), block = suggestBlock(b.chat);
  if (block) return no(block);
  if (b.settings.ok && !b.settings.value.on) return no(`Flows are switched off on ${b.desktop}, and its suggestions with them.`);
  if (!text) return no("Say in a few words what you want to do.");
  if (text.startsWith("/")) return no("That is a command already. Say in plain words what you want to do.");
  if (text.length > SUGGEST_MAX) return no(`That is too long. Keep it under ${SUGGEST_MAX} characters.`);
  return { ok: true, value: Object.freeze({ nodeId: b.nodeId, desktop: b.desktop, chatId: b.chat.id, project: b.chat.project, text }) };
}
/** Whether the desktop and chat are still those of the review. */
export const suggestFits = (r: SuggestReview, now: { nodeId: string; desktop: string; chat: ChatBrief }): boolean =>
  r.nodeId === now.nodeId && r.desktop === now.desktop && r.chatId === now.chat.id && r.project === now.chat.project && suggestBlock(now.chat) === null;

const line = (x: unknown, most: number): string => (typeof x === "string" ? [...x.slice(0, most * 4).replace(/[\p{C}\s]+/gu, " ").trim()].slice(0, most).join("") : "");
const name = (x: unknown): string | null => (typeof x === "string" && /^[A-Za-z0-9][\w:.-]{0,79}$/.test(x) ? `/${x}` : null);
/** The desktop's answer, cut to what is shown. Null: it has none. Undefined: not an answer to this. */
export function readSuggestion(route: unknown): Suggestion | null | undefined {
  if (route === null) return null;
  if (typeof route !== "object") return undefined;
  const r = route as Record<string, unknown>, command = name(r.name);
  // "next" is the step after a flow, which nobody asked for here.
  if (!command || r.kind !== "start") return undefined;
  const others = (Array.isArray(r.alts) ? r.alts : []).slice(0, 3).flatMap((x: { name?: unknown; why?: unknown } | null) => { const c = name(x?.name); return c ? [{ command: c, why: line(x?.why, 200) }] : []; });
  return { command, about: line(r.desc, 200), why: line(r.why, 200), others };
}

export type SuggestAt =
  | { at: "write"; text: string; why: string | null }
  | { at: "look" | "asking"; text: string; review: SuggestReview }
  | { at: "answer"; text: string; review: SuggestReview; got: Suggestion | null }
  | { at: "failed"; text: string; review: SuggestReview; problem: FlowProblem };
export interface Suggester {
  now(): SuggestAt;
  subscribe(f: () => void): () => void;
  /** Only while writing. It asks nobody. */
  write(text: string): void;
  /** To the review, or why not. It asks nobody either. */
  look(b: Board): void;
  /** The yes. The only thing here that sends, once for each review. */
  ask(): void;
  /** False: there is nothing to go back to. An answer that is still out is dropped. */
  back(): boolean;
  /** What is known of the chat now. A review or an answer of another desktop, project or agent goes. */
  see(b: Board): void;
  /** The page is gone, and the words with it. */
  drop(): void;
}
/** One page's life, in memory. */
export function createSuggester(client: Pick<FlowsClient, "suggest">): Suggester {
  let now: SuggestAt = { at: "write", text: "", why: null }, turn = 0;
  const subs = new Set<() => void>(), to = (n: SuggestAt): number => { now = n; const mine = ++turn; for (const f of [...subs]) f(); return mine; };
  return {
    now: () => now,
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
    write(text) { if (now.at === "write") to({ at: "write", text, why: null }); },
    look(b) {
      if (now.at === "look" || now.at === "asking") return;
      const { text } = now, r = suggestReview(b, text);
      to(r.ok ? { at: "look", text, review: r.value } : { at: "write", text, why: r.why });
    },
    ask() {
      if (now.at !== "look") return;
      const { text, review } = now, mine = to({ at: "asking", text, review }), end = (n: SuggestAt) => { if (mine === turn) to(n); };
      client.suggest(review, { confirmed: true }).then(
        (r) => end(r.ok ? { at: "answer", text, review, got: r.value } : { at: "failed", text, review, problem: r.problem }),
        () => end({ at: "failed", text, review, problem: { kind: "uncertain", message: "no answer" } }));
    },
    back() { if (now.at === "write") return false; to({ at: "write", text: now.text, why: null }); return true; },
    see(b) { if (now.at !== "write" && !suggestFits(now.review, b)) to({ at: "write", text: now.text, why: "This chat or its desktop changed since you looked. Look at it again." }); },
    drop() { to({ at: "write", text: "", why: null }); },
  };
}
