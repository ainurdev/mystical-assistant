/* The microphone's one gesture, as Telegram's voice button has it: hold to record, let go to
   finish; drag up while holding and it records on by itself; drag left and it's thrown away.
   The push-to-talk keys are the same hold with no direction to drag in, so Arrow up locks and
   Escape throws away.

   Pure: `step` takes what happened and says what to do about it. Nothing is spent on a tap: the
   microphone opens at the press (`arm`), so no word is lost, but a recording only begins, and asks
   the bridge for time, once the hold has lasted HOLD_MS. components/Voice.tsx feeds it. */

import { chord, type ChordEvent } from "./chord.ts";
import { SHORTCUTS, pressed, type Shortcut } from "./shortcuts.ts";

export const HOLD_MS = 250;
export const LOCK_PX = 56;
export const CANCEL_PX = 90;

export type Hold =
  | { at: "idle" }
  | { at: "pressed" | "holding"; by: "pointer" | "key"; x: number; y: number; dx: number; dy: number }
  | { at: "locked" };
export type HoldEvent =
  | { t: "press"; by: "pointer" | "key"; x?: number; y?: number }
  | { t: "held" }                       // HOLD_MS went by
  | { t: "move"; x: number; y: number }
  | { t: "release" }
  | { t: "lost"; stop?: boolean }       // the release can't be seen any more: another window has the focus
  | { t: "lock" }                       // Arrow up while the keys are held
  | { t: "activate" }                   // Enter, Space or a screen reader on the focused button
  | { t: "finish" } | { t: "cancel" }   // the locked recording's own buttons, Escape
  | { t: "ended" };                     // the recording ended by itself: a limit, a lost line
/** interrupt: stop, and nothing comes of it by itself. drop: nothing was begun. hint: say "hold to record". */
export type HoldAct = "arm" | "begin" | "lock" | "finish" | "interrupt" | "cancel" | "drop" | "hint";

export const IDLE: Hold = { at: "idle" };

export function step(h: Hold, e: HoldEvent): [Hold, HoldAct[]] {
  if (e.t === "ended") return [IDLE, []];
  if (h.at === "idle") {
    if (e.t === "press") return [{ at: "pressed", by: e.by, x: e.x ?? 0, y: e.y ?? 0, dx: 0, dy: 0 }, ["arm"]];
    if (e.t === "activate") return [{ at: "locked" }, ["arm", "begin", "lock"]];
    return [h, []];
  }
  if (h.at === "locked") {
    // Losing sight changes nothing here: nothing has to be let go of. The keys, or the button, end it.
    if (e.t === "finish" || e.t === "activate" || (e.t === "press" && e.by === "key")) return [IDLE, ["finish"]];
    if (e.t === "cancel") return [IDLE, ["cancel"]];
    return [h, []];
  }
  const early = h.at === "pressed";
  switch (e.t) {
    case "held": return early ? [{ ...h, at: "holding" }, ["begin"]] : [h, []];
    case "release": case "finish": return [IDLE, early ? ["drop", "hint"] : ["finish"]];
    // You went to another window mid-hold: it carries on as if you had dragged up, since your
    // letting go there is never seen here. `stop` is a card's: what you can't see you can't answer.
    case "lost": return early ? [IDLE, ["drop"]] : e.stop ? [IDLE, ["interrupt"]] : [{ at: "locked" }, ["lock"]];
    case "cancel": return [IDLE, [early ? "drop" : "cancel"]];
    case "lock": return [{ at: "locked" }, early ? ["begin", "lock"] : ["lock"]];
    case "move": {
      if (h.by !== "pointer") return [h, []];
      const dx = e.x - h.x, dy = e.y - h.y;
      // One direction wins, so a hand drifting left on its way up doesn't throw the words away.
      if (-dy >= LOCK_PX && -dy >= Math.abs(dx)) return [{ at: "locked" }, early ? ["begin", "lock"] : ["lock"]];
      if (-dx >= CANCEL_PX && -dx > Math.abs(dy)) return [IDLE, [early ? "drop" : "cancel"]];
      return [{ ...h, dx, dy }, []];
    }
    default: return [h, []];
  }
}

/** How far along each way the hand is, 0 to 1, for what is drawn. */
export function pull(h: Hold): { lock: number; cancel: number } {
  if (h.at !== "holding" && h.at !== "pressed") return { lock: 0, cancel: 0 };
  const part = (n: number, of: number) => Math.min(1, Math.max(0, n / of));
  return -h.dy >= Math.abs(h.dx) ? { lock: part(-h.dy, LOCK_PX), cancel: 0 } : { lock: 0, cancel: part(-h.dx, CANCEL_PX) };
}

// ---- the push-to-talk keys -----------------------------------------------------------

const bare = (k: string) => k.replace(/\bControl\b/g, "Ctrl");
/** What browsers and the desktop take before a page sees it, or that everyone's hands expect. */
const TAKEN: Record<string, string> = {
  "Ctrl+C": "Copy", "Ctrl+V": "Paste", "Ctrl+X": "Cut", "Ctrl+A": "Select all", "Ctrl+Z": "Undo", "Ctrl+Y": "Redo",
  "Ctrl+Shift+Z": "Redo", "Ctrl+Shift+V": "Paste as plain text", "Ctrl+Shift+C": "the browser's inspector",
  "Ctrl+Shift+I": "the browser's inspector", "Ctrl+Shift+J": "the browser's console", "Ctrl+F": "Find in the page",
  "Ctrl+G": "Find next", "Ctrl+H": "the browser's history", "Ctrl+L": "the address bar", "Ctrl+D": "Bookmark",
  "Ctrl+Shift+D": "Bookmark all tabs", "Ctrl+O": "Open a file", "Ctrl+S": "Save the page", "Ctrl+U": "View source",
  "Ctrl+Q": "Quit", "Ctrl+R": "Reload", "Ctrl+Shift+R": "Reload", "Ctrl+T": "New tab", "Ctrl+M": "Tab moves the focus",
  "Ctrl+Shift+N": "a private window", "Ctrl+Shift+P": "a private window", "Ctrl+Shift+W": "Close the window",
  "Ctrl+Shift+M": "the browser's profiles", "Ctrl+Shift+Delete": "Clear browsing data", "Ctrl+I": "Italic", "Ctrl+E": "the address bar",
  "Ctrl+[": "Less indent", "Ctrl+]": "More indent", "Alt+F4": "Close the window", "Alt+Tab": "Switch windows",
  "Alt+ArrowLeft": "Back", "Alt+ArrowRight": "Forward", "Alt+D": "the address bar", "Alt+E": "the browser's menu", "Alt+F": "the browser's menu",
  "Alt+Enter": "Queue or steer", "Ctrl+Alt+Enter": "Queue or steer", "Alt+Space": "the window's menu", "Alt+ ": "the window's menu",
  "Ctrl+Alt+T": "a terminal, on many desktops", "Ctrl+Alt+L": "Lock the screen", "Ctrl+Alt+Delete": "the system's",
  "Ctrl+Alt+D": "Show the desktop", "Ctrl+Alt+A": "taking a screenshot, in some apps", "Ctrl+Alt+M": "Minimise every window, on a Mac",
  "Ctrl+Alt+H": "Hide the other windows, on a Mac", "Ctrl+Alt+I": "the browser's inspector, on a Mac",
  "Ctrl+Alt+J": "the browser's console, on a Mac", "Ctrl+Alt+Escape": "Force quit", "Ctrl+ ": "the input language",
};

/** Whether `keys` can be the ones held to talk: null, or why not. */
export function talkConflict(keys: string): string | null {
  const k = bare(keys), parts = k.split("+");
  const key = k.endsWith("++") ? "+" : parts.pop()!;
  if (["Ctrl", "Alt", "Shift", "Meta", "Control", "AltGraph", ""].includes(key)) return "Add a letter or another key to it.";
  if (!parts.includes("Ctrl") && !parts.includes("Alt") && !/^F\d+$/.test(key)) return "Start it with Ctrl or Alt, or it would type into your message.";
  if (["Escape", "ArrowUp"].includes(key)) return "Escape and Arrow up do something while you hold it.";
  if (parts.includes("Alt") && !parts.includes("Ctrl") && /^\d$/.test(key)) return `That's ${SHORTCUTS.tabN.label}.`;
  if (parts.length === 1 && parts[0] === "Ctrl" && /^\d$/.test(key)) return `That's ${SHORTCUTS.pick.label}.`;
  if (["F1", "F3", "F5", "F6", "F7", "F11", "F12"].includes(k)) return "The browser uses that one.";
  for (const s of Object.values(SHORTCUTS) as Shortcut[]) {
    if (s !== SHORTCUTS.talk && s.keys.split(" ").some((x) => bare(x) === k)) return `That's “${s.label}”.`;
  }
  return TAKEN[k] ? `That's taken: ${TAKEN[k]}.` : null;
}

type KeyLike = ChordEvent & { repeat?: boolean; getModifierState?: (k: string) => boolean };
/** Does this keydown start the hold? Never one the system repeats, nor AltGr, which types letters
 *  on many keyboards and reads as Ctrl+Alt on Windows. */
export const talkPressed = (e: KeyLike, keys: string) =>
  !!keys && !e.repeat && !e.getModifierState?.("AltGraph") && pressed(chord(e), keys);
/** Does this keyup end it? Any of its keys does: on a Mac ⌘ swallows the letter's own keyup. */
export function talkReleased(e: { key: string; code: string }, keys: string): boolean {
  const parts = bare(keys).split("+");
  if (e.key === "Control" || e.key === "Meta") return parts.includes("Ctrl");
  if (e.key === "Alt" || e.key === "Shift") return parts.includes(e.key);
  const code = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(e.code)?.slice(1).find(Boolean);
  return (code ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key)) === parts[parts.length - 1];
}
