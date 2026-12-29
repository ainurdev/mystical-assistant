import { ASKS_NOTHING } from "../node/index.ts";
import { modeView } from "../profiles/modes.ts";

/**
 * A chat's permission mode in words, for reading before a prompt goes out.
 *
 * A desktop starts a phone's chat in its own NEW_SESSION_PERMISSION_MODE, which is Bypass
 * unless someone changed it, or in a profile's mode, which the chat's row doesn't name. So a
 * mode that wasn't said is told as not known, and never as a careful one.
 */
export interface ModeWords {
  label: string;
  text: string;
  /** careless: commands run without a card. unknown: they may. unread: no message may leave yet. */
  tone: "careless" | "asks" | "unknown" | "unread";
}

/** Names for the modes in ASKS_NOTHING, which decides. */
const CARELESS: Record<string, string> = { bypassPermissions: "Bypass", "full-access": "Full access", yolo: "Yolo" };

/** `failed` and `editor` as in ModeView. The agent, `who.agent` or `agent`: an id means nothing without
 *  it (Codex's "auto" isn't Claude's), so another agent's mode is told in that agent's words, and one
 *  not known there is unknown. Nobody named: read as Claude's, which every older desktop runs. */
export function sayMode(mode: string | null | undefined, desktop: string, { failed, editor, who, agent = who?.agent }: { failed?: boolean; editor?: boolean; who?: { agent: string } | null; agent?: string } = {}): ModeWords {
  if (!mode && editor) return { label: "Mode not known", tone: "unknown", text: `This chat was started in an editor or a terminal. Your first message from here gives it ${desktop}'s own mode for new chats, which is usually Bypass: then commands run without asking you.` };
  if (!mode && failed) return { label: "Mode not known", tone: "unread", text: `This chat's permission mode on ${desktop} couldn't be read, so nothing is sent until it can be.` };
  if (!mode) return { label: "Mode not known", tone: "unknown", text: `${desktop} didn't say which permission mode this chat has. Commands may run without asking you.` };
  if (ASKS_NOTHING.has(mode)) return { label: CARELESS[mode] ?? mode, tone: "careless", text: "Commands run and files change without asking you." };
  if (agent && agent !== "claude") {
    const { label, text, tone } = modeView(agent, mode, true);
    return { label, text, tone: tone === "unknown" ? tone : tone === "free" ? "careless" : "asks" };
  }
  switch (mode) {
    case "default": return { label: "Ask first", tone: "asks", text: `It asks before anything ${desktop} hasn't already allowed.` };
    case "acceptEdits": return { label: "Accept edits", tone: "asks", text: "Files change without asking you. It asks before other commands." };
    case "plan": return { label: "Plan", tone: "asks", text: "It makes a plan and asks before it carries it out." };
    case "auto": return { label: "Auto", tone: "asks", text: "The agent decides which commands it asks you about." };
    case "dontAsk": return { label: "Don't ask", tone: "asks", text: `Only what ${desktop} already allows runs. The rest is refused without asking you.` };
    default: return { label: mode, tone: "unknown", text: "This app doesn't know this mode. Commands may run without asking you." };
  }
}
