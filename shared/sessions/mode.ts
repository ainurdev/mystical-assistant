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
  /** careless: commands run without a card. unknown: they may. */
  tone: "careless" | "asks" | "unknown";
}

// shortcut: the same three as ASKS_NOTHING in shared/node/controls.ts, which this branch's base doesn't have. Import that once both are in.
const CARELESS: Record<string, string> = { bypassPermissions: "Bypass", "full-access": "Full access", yolo: "Yolo" };

export function sayMode(mode: string | null | undefined, desktop: string): ModeWords {
  if (!mode) return { label: "Mode not known", tone: "unknown", text: `${desktop} didn't say which permission mode this chat has. Commands may run without asking you.` };
  if (Object.hasOwn(CARELESS, mode)) return { label: CARELESS[mode]!, tone: "careless", text: "Commands run and files change without asking you." };
  switch (mode) {
    case "default": return { label: "Ask first", tone: "asks", text: `It asks before anything ${desktop} hasn't already allowed.` };
    case "acceptEdits": return { label: "Accept edits", tone: "asks", text: "Files change without asking you. It asks before other commands." };
    case "plan": return { label: "Plan", tone: "asks", text: "It makes a plan and asks before it carries it out." };
    case "auto": return { label: "Auto", tone: "asks", text: "The agent decides which commands it asks you about." };
    case "dontAsk": return { label: "Don't ask", tone: "asks", text: `Only what ${desktop} already allows runs. The rest is refused without asking you.` };
    default: return { label: mode, tone: "unknown", text: "This app doesn't know this mode. Commands may run without asking you." };
  }
}
