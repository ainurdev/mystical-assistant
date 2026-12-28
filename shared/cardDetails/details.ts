/**
 * What a waiting card says beyond its buttons: whether all of it can be read here, what its
 * command does, whether a Deny can carry words, and what this phone must leave to the desktop.
 *
 * It decides nothing and sends nothing. The chat's session keeps the card, its identity and its
 * one answer (shared/sessions/session.ts); this reads the same card and gives it reasons.
 *
 * Read from the desktop at 89bc66d1:
 *  - `cmd.explain` says an explanation of exactly this text is coming, and `explain` on the
 *    pending card is how it stands (cmdexplain.py). Nothing here can ask for one, on purpose.
 *  - The respond route takes a note with a Deny (4,000 characters, the rest is cut without a
 *    word) and answers `noted`. Claude gets the note, and so do Mystical's own cards. Codex's
 *    and an ACP agent's own cards take yes or no only, and the note is dropped (AcpJob.respond).
 *  - Anything but "deny" allows. So what isn't surely a permission card gets no Allow.
 *  - A card that starts helpers (`delegate`, `spawn_on_node`) can only be denied here: it doesn't say
 *    which machine of that name, nor all of a task. shared/node's helperCard reads it, where there is one.
 *  - Three kinds wait: permission, question, secret. Computer use comes as a question with a
 *    `computer` field, and a server's sign-in as a permission for its tool.
 */
import { onPlace, placeName, UNKNOWN_PLACE, type Card, type CardRef, type Place, type QuestionAnswer } from "../node/index.ts";
import { commandOf, isUnclear, type Command } from "./shell.ts";

/** Fields the desktop sends that shared/node's Card doesn't name. Read one by one: nothing here trusts their shape. */
type Raw = Record<string, unknown>;
const raw = (x: unknown): Raw => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Raw) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

export type Explanation =
  | { state: "loading" }
  /** `by`: the model's name. Its words can be wrong, and never stand in for the command. */
  | { state: "ready"; text: string; by: string; note: string }
  | { state: "none"; note: string };

export interface Guidance {
  kind: "secret" | "computer" | "sign_in" | "unknown" | "broken";
  title: string;
  /** What the agent said it is for. Its words, not the desktop's. */
  why: string;
  /** What to do on the desktop, in order. */
  steps: string[];
  /** What this phone won't do, and why. */
  care: string;
}

export interface CardDetails {
  /** The command, whole and as sent. Null: the card isn't about one. */
  command: Command | null;
  /** Null: none is coming, so no place is kept for it. */
  explanation: Explanation | null;
  /** Why it can't be allowed from here, in words. Null: it can, once it was read. */
  refuse: string | null;
  /** It starts helpers: Deny only, whatever else is on the card or still loading. `refuse` is set too. shared/node's helperCard, where there is one, says more. */
  helpers: boolean;
  /** Why a Deny can't carry words. Null: it can. */
  noWords: string | null;
  /** Set for what only the desktop can answer. The card has no Allow then. */
  guidance: Guidance | null;
}

/** The most of a card that isn't a command that `asking()` draws (shared/sessions/card.ts). */
const DRAWN = 20_000;
/** A command past this isn't one a person reads on a phone. */
export const READABLE = 200_000;
/** The desktop's own cap on a Deny's words. */
export const MOST_WORDS = 4000;
/** Past the desktop's limit of 60 s: it isn't coming (its web pages wait as long). */
export const GIVE_UP_MS = 75_000;

/** Whether an entry of `pending` is one at all. A list from a desktop gone wrong must not end the app. */
export const isCard = (x: unknown): x is Card => !!str(raw(x).request_id) && !!str(raw(x).kind);

const gateway = (c: Card): boolean => raw(c).gateway === true || c.request_id.startsWith("gw-");
/** Claude Code's stand-ins for a server that wants a login: one starts it, one takes the address that ends it. */
const SIGN_IN = /^mcp__.+__(authenticate|complete_authentication)$/;

/** As shared/node's startsHelpers reads it. When in doubt, yes: that only takes an Allow away. */
export const isHelpers = (card: Card): boolean => card.kind === "permission"
  && (card.tool_name === "delegate" || card.tool_name === "spawn_on_node" || raw(card).target != null || (gateway(card) && /^Start (\d+) helpers?(?: on (.+))?$/.test(str(card.summary))));

export function commandIn(card: Card): Command | null {
  if (card.kind !== "permission" || isHelpers(card)) return null;
  const got = commandOf(card), meta = raw(card.cmd);
  // What is said of the text counts only when it was surely said.
  return got && card.cmd ? { ...got, complete: meta.complete === true && !!str(meta.digest), ask: str(meta.ask) || undefined, cwd: str(meta.cwd) || undefined, reason: str(meta.reason) || undefined } : got;
}

/** `waited`: this card has shown "loading" for GIVE_UP_MS. */
export function explanationOf(card: Card, waited = false): Explanation | null {
  const cmd = commandIn(card), said = raw(raw(card).explain);
  if (!cmd?.complete || raw(card.cmd).explain !== true) return null;
  const none = (note = ""): Explanation => ({ state: "none", note: note || "No explanation this time." });
  // About another text: an earlier card's, or this one's before it changed.
  if (said.digest !== cmd.digest) return none();
  if (said.state === "loading") return waited ? none() : { state: "loading" };
  if (said.state === "off") return none("Explanations are turned off on the desktop.");
  const text = str(said.text).trim().slice(0, 2000);
  return said.state === "ready" && text ? { state: "ready", text, by: str(said.by) || "A model", note: str(said.note) } : none(said.state === "unavailable" ? str(said.note) : "");
}

function computerIn(card: Card): { why: string } | null {
  if (card.kind !== "question" || !Array.isArray(card.questions)) return null;
  const about = card.questions.map((q) => raw(q).computer).find((x) => x !== undefined && x !== null);
  return about === undefined ? null : { why: str(raw(about).why) };
}

const readable = (card: Card): boolean => Array.isArray(card.questions) && card.questions.length > 0
  && card.questions.every((q) => !!str(raw(q).question) && Array.isArray(raw(q).options) && (raw(q).options as unknown[]).every((o) => !!str(raw(o).label)));

/** What a yes to a plan would take along besides the plan itself, such as commands it may then run. Null: nothing. */
export function besidePlan(card: Card): string | null {
  if (card.tool_name !== "ExitPlanMode") return null;
  const { plan: _, planFilePath: _at, ...rest } = raw(card.input);
  return Object.keys(rest).length ? JSON.stringify(rest, null, 2) : null;
}

/** For a card this phone must not answer with a yes. Null: an ordinary permission or question. */
export function guidanceOf(card: Card, desktop: string, place: Place = UNKNOWN_PLACE): Guidance | null {
  const open = `Open this chat in Mystical on ${desktop}.`, machine = placeName(place, desktop), here = place.at === "here";
  if (card.kind === "secret") {
    const name = str(raw(card).name), known = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name);
    return {
      kind: "secret", title: known ? `The agent asks for ${name}` : "The agent asks for a key or password", why: str(raw(card).why),
      steps: [open, "Above the message box there, paste it and press Save. It goes into the project's .env file, not into the chat.", "Or press Decline there, and the agent goes on without it."],
      care: "Don't type it on this phone. What you write in a chat stays in the chat.",
    };
  }
  const computer = computerIn(card);
  if (computer) {
    return {
      kind: "computer", title: `The agent wants to control apps${onPlace(place, desktop)}`, why: computer.why,
      steps: [open, "Check which apps it names, and choose Allow apps or Deny there.", `Stay near ${here ? "it" : machine}: Esc on that computer stops it at any time.`],
      care: "This phone can't show or stop what it does there, so it can only deny it.",
    };
  }
  if (card.kind === "permission" && SIGN_IN.test(card.tool_name ?? "")) {
    return {
      kind: "sign_in", title: `The agent wants to sign in to ${card.tool_name!.split("__")[1]}`, why: "",
      steps: [open, `Allow it there. The sign-in page opens in the browser of ${here ? "that computer" : machine}, and has to finish there.`],
      care: "Signing in stays on the computer, so this phone can only deny it.",
    };
  }
  if (card.kind === "question" && !readable(card)) {
    return { kind: "broken", title: "This question didn't arrive whole", why: "", steps: [open, "Answer it there."], care: "Nothing was answered from this phone." };
  }
  if (card.kind === "permission" || card.kind === "question") return null;
  return { kind: "unknown", title: "This app doesn't know this kind of request", why: str(card.summary), steps: [open, "Answer it there."], care: "It may need a newer version of this app." };
}

/** Why this card gets no Allow on a phone. Asked for the buttons, and again right before an Allow leaves. */
export function refuseAllow(card: Card, desktop: string): string | null {
  const there = `Deny it here, or decide on ${desktop}.`;
  if (!isCard(card) || card.kind !== "permission") return `This can't be allowed from this phone. Answer it on ${desktop}.`;
  if (isHelpers(card)) return `This starts helpers, and the card can't show all of what would start. ${there}`;
  const special = guidanceOf(card, desktop);
  if (special) return special.care;
  const cmd = commandIn(card), input = raw(card.input);
  if (cmd) {
    if (!cmd.complete) return `Only part of this command is on the card, and what runs may be longer. ${there}`;
    if (!cmd.text.trim()) return `The card doesn't say what would run. ${there}`;
    // The request the agent holds is what runs. A masked or quoted text differs from it on purpose.
    if (!cmd.masked && !cmd.argv && str(input.command) && input.command !== cmd.text) return `The card shows another command than the one that would run. ${there}`;
    return cmd.text.length > READABLE ? `This is too long to read on a phone. ${there}` : null;
  }
  if (isUnclear(card) || card.unclear === true) return `This came without its full details, so there may be more to it. ${there}`;
  const plan = card.tool_name === "ExitPlanMode" ? str(input.plan) : "";
  const size = plan ? plan.length + (besidePlan(card)?.length ?? 0) : (Object.keys(input).length ? JSON.stringify(input, null, 2).length : 0) + (card.detail || card.summary || "").length;
  if (!size) return `The card doesn't say what it would do. ${there}`;
  return size >= DRAWN ? `This is too long to show here in full. ${there}` : null;
}

/** Why a Deny of this card can't carry words, or null. By its id, which keeps its agent's mark through every machine. */
export function refuseWords(card: Card): string | null {
  if (card.kind !== "permission") return "Only a Deny takes a reason.";
  return !gateway(card) && /^(cx|acp)-/.test(card.request_id) ? "This agent takes only yes or no. Deny it, then tell it in the chat what to do instead." : null;
}

export const detailsOf = (card: Card, desktop: string, waited = false, place: Place = UNKNOWN_PLACE): CardDetails => ({
  command: commandIn(card), explanation: explanationOf(card, waited), refuse: refuseAllow(card, desktop), helpers: isHelpers(card), noWords: refuseWords(card), guidance: guidanceOf(card, desktop, place),
});

/** Known prints of keys and tokens. It misses a password: that is what the words beside the field are for. */
const KEYS = new RegExp(["\\bsk-[\\w-]{16,}", "\\b[rs]k_(live|test)_\\w{10,}", "\\bgh[pousr]_\\w{20,}", "\\bgithub_pat_\\w{20,}", "\\bglpat-[\\w-]{16,}", "\\bxox[abeprs]-[\\w-]{10,}",
  "\\bAKIA[0-9A-Z]{16}\\b", "\\bAIza[\\w-]{30,}", "\\beyJ[\\w-]{10,}\\.eyJ[\\w-]{10,}", "-----BEGIN [A-Z ]*PRIVATE KEY"].join("|"));

/** Whether something in it looks like a key: such words are kept nowhere. */
export const holdsKey = (text: string): boolean => KEYS.test(text);
/** Why these words can't go along, or null. For a Deny's reason and for a question's own words. */
export function refuseText(text: string): string | null {
  if (text.trim().length > MOST_WORDS) return `That's too long: ${MOST_WORDS.toLocaleString("en")} characters at most.`;
  return KEYS.test(text) ? "This looks like a key or a token. Take it out: these words stay in the chat." : null;
}

const WANTS = /\b(paste|enter|type|provide|share|send|give me|tell me|what(?:'s| is) (?:your|the))\b[^.?!]{0,60}\b(passwords?|passphrase|passcode|pin code|api[ _-]?keys?|secrets?|private key|(?:access|auth|bearer|api|refresh)[ _-]?tokens?|one[- ]time code|2fa|otp|recovery codes?|credentials?)\b/i;
/** A question that asks for a key in words. Its choices can be picked; words of your own can't be typed. */
export const asksForSecret = (question: unknown): boolean => WANTS.test(str(raw(question).question));

/** The answer that denies computer use, as the desktop's own card gives it. Null when the card has no such choice. */
export function denyComputer(card: Card): QuestionAnswer[] | null {
  if (!computerIn(card) || !readable(card)) return null;
  const at = card.questions!.findIndex((q) => !!raw(q).computer);
  return card.questions![at]!.options.some((o) => o.label === "Deny") ? card.questions!.map((q, i) => ({ header: q.header, labels: i === at ? ["Deny"] : [] })) : null;
}

/** Why these answers can't go from here, or null. Asked right before they leave, whatever the screen let through. */
export function refuseAnswer(card: Card, answers: readonly QuestionAnswer[], desktop: string): string | null {
  const special = guidanceOf(card, desktop);
  if (special) return JSON.stringify(answers) === JSON.stringify(denyComputer(card)) ? null : `${special.care} Answer it on ${desktop}.`;
  for (const [i, a] of answers.entries()) {
    const wrong = a.notes?.trim() ? (asksForSecret(card.questions?.[i]) ? `Type a key only on ${desktop}. Pick one of the choices here, or answer there.` : refuseText(a.notes)) : null;
    if (wrong) return wrong;
  }
  return null;
}

/** All of what a person reads on a card that `sameCard` doesn't compare: where, why, which machine. An explanation isn't part of it. */
export function sealOf(card: Card): string {
  const c = raw(card), { explain: _, ...cmd } = raw(c.cmd);
  return JSON.stringify([card.request_id, card.kind, cmd, c.unclear, c.name, c.why, c.target, c.gateway, card.at]);
}
export const sameAsk = (a: Card, b: Card): boolean => sealOf(a) === sealOf(b);
/** Names one card for good, for what is typed on it. Shown anew after a lost answer, it is still that one. */
export const cardId = (nodeId: string, { chatId, jobId, card }: CardRef): string => JSON.stringify([nodeId, chatId, jobId, sealOf(card)]);
/** Changes when the explanation does: with this, a chat draws it without waiting for the next event. */
export const explainMark = (card: Card): string => JSON.stringify(raw(card).explain ?? null);

/** After a Deny with words that the desktop took. Null: they went along. */
export const sayNoted = (noted: boolean, desktop: string): string | null => (noted ? null : `Denied. ${desktop} didn't confirm that the agent got your reason. Say it in the chat if it matters.`);
