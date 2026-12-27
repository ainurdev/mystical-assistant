/**
 * A question an agent asked in the last words of its answer, and not with a card.
 *
 * The desktop puts such a chat under "Needs you" (runner.asked_sessions) and docks the question over the message
 * box, with the replies it seems to wait for (dashboard askdock.ts `docked`). It is no card: nothing waits in
 * `pending`, it has no request id, and a reply to it is an ordinary message that starts a turn. So it can never
 * answer a permission, helpers, a key or an account, and `Asked` is kept apart from `CardView` for that.
 *
 * `askBack` is the dashboard's own (web/src/lib/askback.ts). contract/questions asks both the same.
 */
import { stripViews } from "../views/index.ts";
import type { RunEvent } from "../node/index.ts";

export interface Asked {
  /** The turn whose answer it ends. A reply counts for that turn alone. */
  key: string;
  question: string;
  /** Replies to tap. Empty: only words of one's own fit. */
  options: string[];
}
/** The reply that says there is nothing to do: it drops the question, as on the desktop, and starts no turn. */
export const NOTHING = "No";

/** The question at the end of a turn that is over, or null. */
export function askedIn(turn: string, events: readonly RunEvent[]): Asked | null {
  const last = [...events].reverse().find((e) => e.type === "result") as { result?: unknown; is_error?: unknown } | undefined;
  if (!last || last.is_error || typeof last.result !== "string" || last.result.startsWith("Unknown command:")) return null;
  const got = askBack(stripViews(last.result));
  return got && { key: turn, question: got.question, options: got.options };
}

interface AskBack {
  /** Everything before the question — still the body of the result. */
  body: string;
  question: string;
  /** Suggested replies, empty when the question is open-ended. */
  options: string[];
}

// "Want me to X, or Y?" — the only shape we trust enough to split into two
// alternatives. Anything else that opens yes/no-ish gets Yes/No.
const ACT = /^(?:so[,]?\s+)?(?:do you want me to|would you like me to|want me to|should i|shall i|can i|may i)\s+/i;
// A wh-question wants an answer in your own words. Anything else closing a turn
// is a yes/no — including the bare imperatives ("Commit it now?") that no
// auxiliary leads, which used to get no chips at all and had to be typed out.
const OPEN = /^(?:so[,]?\s+)?(?:what|which|where|when|who|whom|whose|why|how)\b/i;
// A chip carrying half a paragraph is worse than no chip.
const MAX_OPT = 64;

/** Start of the last sentence — a sentence end followed by space, or a line
 *  break (a question is often its own bullet or paragraph). */
function questionStart(t: string): number {
  const re = /(?:[.!?:]["'`)\]]*\s+|\n)/g;
  let start = 0;
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const end = m.index + m[0].length;
    if (end < t.length) start = end;
  }
  return start;
}

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
// Chips are plain text — backticks and list bullets are markdown, not an answer.
const alt = (s: string) => s.replace(/`/g, "").replace(/^[-*\s]+/, "").replace(/[\s,.;]+$/, "").trim();

function optionsFor(question: string): string[] {
  const core = question.replace(/\?+\s*$/, "").trim();
  const lead = ACT.exec(core);
  if (lead) {
    const rest = core.slice(lead[0].length);
    const i = rest.toLowerCase().lastIndexOf(" or ");
    if (i > 0) {
      const a = alt(rest.slice(0, i));
      const b = alt(rest.slice(i + 4));
      if (a && b && a.length <= MAX_OPT && b.length <= MAX_OPT) return [cap(a), cap(b)];
    }
    return ["Yes", "No"];
  }
  return OPEN.test(core) ? [] : ["Yes", "No"];
}

// "- **A · TOKEN** (recommended): …", "B) Redis, fast", "**Option 2:** …": the
// lettered lines right above a "Which…?" are the replies it is waiting for. Same
// reading as the Stop hook that sends such a turn back for a card (bridge/askhook.py);
// these chips are for what still gets through, and for agents it can't reach.
const KEYED = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:option\s+)?([A-D]|[1-4])(?:\*\*|__)?\s*[·.):—–-]\s*(.*)$/i;

function lettered(body: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const line of body.split("\n").slice(-16)) {
    const m = KEYED.exec(line);
    if (!m || seen.has(m[1]!.toUpperCase())) continue;
    // The name: a bold run, or up to the first ":", " — " or " (".
    const name = alt(m[2]!.replace(/^[*_\s]+/, "").split(/\*\*|__|:|\s+[—–-]\s+|\s+\(/)[0]!).slice(0, 40).trim();
    if (!name) continue;
    seen.add(m[1]!.toUpperCase());
    out.push(`${m[1]!.toUpperCase()} · ${name}`);
  }
  return out.length >= 2 ? out : [];
}

export function askBack(text: string): AskBack | null {
  const t = text.replace(/\s+$/, "");
  if (!t.endsWith("?")) return null;
  const cut = questionStart(t);
  // Keep the question's own markdown — it renders; only a list bullet goes.
  const question = t.slice(cut).replace(/^[-*>\s]+/, "").trim();
  // A whole paragraph ending in "?" is rhetorical or a heading, not an ask.
  if (!question.endsWith("?") || question.length > 240) return null;
  const body = t.slice(0, cut).replace(/\s+$/, "");
  const options = optionsFor(question);
  return { body, question, options: options.length ? options : lettered(body) };
}
