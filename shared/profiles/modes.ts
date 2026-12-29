/**
 * What a permission mode lets an agent do, for a profile that isn't running yet.
 *
 * An id means nothing without its agent: Kimi's "auto" isn't Claude's. So a mode counts as one
 * that asks only for the agent it was read of, and every other one is "unknown", which is
 * treated like one that asks nothing. A mode nobody set is never told as a careful one either:
 * the desktop's owner can change what stands in for it at any time.
 */
import { ASKS_NOTHING } from "../node/index.ts";

/** free: nothing is asked. quiet: nothing is asked and the rest is refused. unknown: it may ask nothing. */
export type Tone = "asks" | "quiet" | "free" | "unknown";
export interface ModeView {
  /** What runs, or null when nobody said. */
  id: string | null;
  /** The profile or the chat names it. False: the desktop's own stands in, and `id` is what that is now. */
  named: boolean;
  label: string;
  text: string;
  tone: Tone;
  /** 0 changes nothing … 4 asks nothing. Unknown counts as 4. */
  reach: number;
}

const FREE = "Commands run and files change without asking you.";
type Row = readonly [label: string, text: string, tone: Tone, reach: number];
const KNOWN: Record<string, Record<string, Row>> = {
  claude: {
    plan: ["Plan", "Makes a plan and asks before carrying it out.", "asks", 0],
    default: ["Ask first", "Asks before anything the desktop hasn't already allowed.", "asks", 1],
    dontAsk: ["Don't ask", "You aren't asked. What the desktop already allows runs, and the rest is refused.", "quiet", 1],
    acceptEdits: ["Accept edits", "Files change without asking you. Asks before other commands.", "asks", 2],
    auto: ["Auto", "The agent decides which commands it asks you about.", "asks", 3],
    bypassPermissions: ["Bypass", FREE, "free", 4],
  },
  codex: {
    "read-only": ["Read only", "Changes no files. Asks before it goes further.", "asks", 0],
    ask: ["Ask first", "Asks before commands it doesn't trust.", "asks", 1],
    auto: ["Auto", "Works in the project without asking you, and asks before it goes outside.", "asks", 3],
    "full-access": ["Full access", FREE, "free", 4],
  },
};

/** `label`: the agent's own name for it, where a desktop gave one. */
export function modeView(agent: string, id: string | null | undefined, named: boolean, label?: string): ModeView {
  if (!id) return { id: null, named: false, label: "Not known", text: "Nobody said which mode this is. Commands may run without asking you.", tone: "unknown", reach: 4 };
  const agents = Object.hasOwn(KNOWN, agent) ? KNOWN[agent]! : {}, row = Object.hasOwn(agents, id) ? agents[id] : undefined;
  if (row) return { id, named, label: row[0], text: row[1], tone: row[2], reach: row[3] };
  if (ASKS_NOTHING.has(id)) return { id, named, label: label ?? id, text: FREE, tone: "free", reach: 4 };
  return { id, named, label: label ?? id, text: "This app doesn't know this mode. Commands may run without asking you.", tone: "unknown", reach: 4 };
}

/** Whether a person has to be warned: it asks nothing, may ask nothing, or nobody set it. */
export const needsCare = (m: ModeView): boolean => m.tone !== "asks" || !m.named;
/** Whether going from one to the other lets more happen without a question. */
export const looser = (from: ModeView, to: ModeView): boolean => to.reach > from.reach || (from.tone === "asks" && to.tone !== "asks");
