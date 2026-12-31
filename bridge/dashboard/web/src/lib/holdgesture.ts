/* The keys that can be held to talk, which only the dashboard has. The hold itself is the phone's
   too, and lives in shared/dictation/gesture.ts. */

import { chord, type ChordEvent } from "./chord.ts";
import { SHORTCUTS, pressed, type Shortcut } from "./shortcuts.ts";

export * from "../../../../../shared/dictation/gesture.ts";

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
