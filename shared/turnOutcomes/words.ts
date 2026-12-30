/**
 * A turn's end in plain words: what happened, and what a person can do. Every sentence is written here;
 * nothing a desktop or an agent said is put in one, apart from the desktop's name.
 *
 * What to do next is only said where it can be done and nothing else has a say in it: on the chat's last
 * turn, with the desktop connected, no card waiting, and no row about a limit (shared/limitRecovery) that
 * answers the same. It never says that a turn will go on by itself, since no turn row tells that.
 */
import type { Cause, TurnEnding } from "./read.ts";

/** The parts of an open chat this needs. shared/sessions' `Snapshot` fits. */
export interface OpenChat {
  link: string;
  access: string;
  cards: readonly unknown[];
  chat: { origin?: string | null; node?: string | null } | null;
}
export interface EndingContext {
  desktop: string;
  online: boolean;
  writes: boolean;
  /** A card waits in this chat. It comes first. */
  waits: boolean;
  /** A paired device made the chat there, or who made it isn't known here. That desktop never goes on in it by itself (runner._maybe_auto_resume, recovery.recover). */
  paired: boolean;
  /** Its turns run on a third machine, so a sign-in or an update belongs there. */
  elsewhere: boolean;
  /** The app has the row that says and settles what happens after a limit (mobile/src/limitRecovery). */
  limitRow: boolean;
}
export type EndingTone = "quiet" | "care" | "bad";
export interface EndingWords { title: string; text: string; next: string | null; tone: EndingTone }

/** A chat that came back from another machine keeps `{"id": ""}`. */
function runsElsewhere(node: string | null | undefined): boolean {
  if (!node) return false;
  try { const n: unknown = JSON.parse(node); return typeof n !== "object" || n === null || !!(n as { id?: unknown }).id; } catch { return true; }
}
export function endingContext(now: OpenChat, desktop: string, limitRow = false): EndingContext {
  return { desktop, online: now.link === "online", writes: now.access === "drive", waits: now.cards.length > 0,
    paired: !now.chat?.origin || /^(?:node|mirror):/.test(now.chat.origin), elsewhere: runsElsewhere(now.chat?.node), limitRow };
}

interface Says {
  title: string;
  tone: EndingTone;
  /** `at`: the machine it ran on, inside a sentence. `desktop`: the one that keeps the chat. */
  text: (at: string, desktop: string) => string;
  /** To do at that machine first. */
  there?: (at: string) => string;
  /** Then, in this chat. */
  here?: string;
  /** After such an end a desktop can start the next turn unasked (runner._maybe_auto_resume, recovery.recover, a sign-in). */
  self?: true;
}
const LOOK = "Look at what it had done, then send a message to go on.", AGAIN = "Send your message again.";
const AGENTS: Record<string, string> = { codex: "Codex", kimi: "Kimi" };
const SAYS: Record<Cause, Says> = {
  delivered: { title: "Answered, then failed", tone: "care", text: () => "An answer arrived before the turn failed.", here: "Read the answer above first. You may not need to send anything again." },
  stopped: { title: "Stopped", tone: "quiet", text: () => "Someone stopped this turn. It didn't fail.", here: "What it had done is kept. Send a message to go on." },
  interrupted: { title: "Cut off", tone: "care", text: (at) => `It ended without a word, most likely because Mystical restarted on ${at}.`, here: LOOK, self: true },
  restarted: { title: "Cut off by a restart", tone: "care", text: (at) => `Mystical restarted on ${at} while this ran.`, here: LOOK, self: true },
  timeout: { title: "Ended after a long silence", tone: "bad", text: () => "The agent gave no sign of life for too long, so Mystical ended it.", here: LOOK, self: true },
  agent_login: { title: "Signed out", tone: "bad", text: (at) => `The agent has no working sign-in on ${at}.`, there: (at) => `Sign in on ${at}, under Settings, Accounts.`, here: AGAIN, self: true },
  auth: { title: "Couldn't start", tone: "bad", text: (at) => `Claude Code is missing on ${at}, or its sign-in no longer works.`, there: (at) => `Check it on ${at}, under Settings, Accounts.`, here: AGAIN, self: true },
  limit: { title: "Usage limit reached", tone: "care", text: () => "The login it ran on reached its usage limit.", here: "Send a message after the limit resets.", self: true },
  credits: { title: "Needs credits", tone: "bad", text: () => "The login it ran on needs extra usage credits. Waiting doesn't change that.", there: (at) => `Add credits, or choose another login on ${at}.`, here: AGAIN },
  overloaded: { title: "The AI service failed", tone: "bad", text: () => "The service was too busy or had an error of its own. Your work didn't cause it.", here: "Wait a moment, then send a message to go on.", self: true },
  connection: { title: "The connection was lost", tone: "care", text: (at) => `Claude couldn't be reached from ${at}, or the connection dropped partway.`, here: "Once the network there is back, send a message to go on.", self: true },
  context: { title: "The chat is too long", tone: "bad", text: () => "It no longer fits in what the model can read at once.", here: "Go on in a new chat, and say there what matters from this one." },
  outdated: { title: "Claude Code is too old", tone: "bad", text: (at) => `The version on ${at} doesn't know this model.`, there: (at) => `Update Claude Code on ${at}, or choose another model.`, here: AGAIN },
  empty: { title: "Ended without an answer", tone: "bad", text: () => "The agent was working, then gave an empty answer.", here: LOOK, self: true },
  silent: { title: "Ended before it began", tone: "bad", text: () => "It ended before the agent said anything.", here: AGAIN, self: true },
  crashed: { title: "Ended with an error", tone: "bad", text: (_at, desktop) => `The agent stopped unexpectedly. The error itself is in this chat on ${desktop}.`, here: LOOK, self: true },
  failed: { title: "Failed", tone: "bad", text: () => "It ended with an error, and no reason was recorded.", here: LOOK, self: true },
  held: { title: "Waits for you", tone: "care", text: () => "A message from a paired device set this going. Where the chat runs, or what that device may do, has changed or can't be confirmed, so Mystical didn't go on by itself. Nothing ran.", here: "Look at where this chat runs, then send a message to go on." },
  newer: { title: "Failed", tone: "bad", text: (_at, desktop) => `The reason is one this app doesn't know yet. It is in this chat on ${desktop}.`, here: LOOK, self: true },
  mixed: { title: "End not clear", tone: "care", text: (_at, desktop) => `${desktop} says that this turn finished and also that it failed. Words that could be an error's are left out here, and are in this chat on ${desktop}.`, here: LOOK },
  unsaid: { title: "Failed", tone: "bad", text: (_at, desktop) => `This phone wasn't told why. Look at this chat on ${desktop}.`, here: LOOK, self: true },
  unseen: { title: "End not known", tone: "care", text: () => "It is over, but this phone has no record of how it ended.", here: LOOK, self: true },
};

/** `delivered` on the desktop's word alone. */
const UNCLEAR: Says = { title: "Failed", tone: "bad", text: (_at, desktop) => `${desktop} kept some last words, but this phone can't tell whether they are an answer or an error.`, there: (at) => `Read them in this chat on ${at} before you send anything again.` };

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export function sayEnding(e: TurnEnding, x: EndingContext): EndingWords {
  const says = e.cause === "delivered" && !e.answer ? UNCLEAR : SAYS[e.cause], at = x.elsewhere ? "the machine it runs on" : x.desktop;
  const agent = e.agent && Object.hasOwn(AGENTS, e.agent) ? AGENTS[e.agent] : null;
  const what = e.cause === "agent_login" && agent ? `${agent} has no working sign-in on ${at}.` : says.text(at, x.desktop);
  const text = [
    e.basis === "guessed" ? `This is read from the form of the error, so it may be something else. ${what}` : what,
    e.stopped ? "A stop is on record too." : "",
    e.asked ? "A question or approval was still open, and can't be answered any more." : "",
    e.open ? "Background work it started is still running, so the turn isn't over yet."
      : e.background ? `${e.background === 1 ? "A background command" : `${e.background} background commands`} it started ${e.background === 1 ? "has" : "have"} no end on record.` : "",
    e.after === "carried" ? "Mystical went on with it in the next turn." : "",
  ].filter(Boolean).join(" ");
  return { title: e.open ? "Its answer failed" : says.title, text: cap(text), next: nextOf(e, x, says, at), tone: says.tone };
}

function nextOf(e: TurnEnding, x: EndingContext, says: Says, at: string): string | null {
  if (e.after !== "nothing" || e.open || x.waits) return null;
  // That row knows credits only from the desktop's own reason.
  if (x.limitRow && (e.cause === "limit" || (e.cause === "credits" && e.basis === "said"))) return null;
  if (!x.online) return `${cap(x.desktop)} isn't connected now, so the chat may have gone on since.`;
  const there = says.there?.(says === UNCLEAR ? x.desktop : at);
  if (!x.writes) return there ?? null;                 // the chat says itself why this phone can't write
  // Another agent's turn is only taken up again after its sign-in.
  const may = says.self && !x.paired && (!e.other || e.cause === "agent_login");
  const here = says.here && (may ? `It may go on by itself. If it doesn't: ${says.here.charAt(0).toLowerCase()}${says.here.slice(1)}` : says.here);
  return [there, here].filter(Boolean).join(" ") || null;
}
