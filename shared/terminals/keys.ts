/**
 * What a key or a typed line is in bytes. Everything a phone sends to a shell is made here, from a
 * tap, a keyboard or a paste. Nothing a program prints ever comes in.
 */
export type Key = "enter" | "tab" | "back-tab" | "esc" | "backspace" | "delete" | "up" | "down" | "left" | "right" | "home" | "end" | "page-up" | "page-down";

const FIXED: Partial<Record<Key, string>> = { enter: "\r", tab: "\t", "back-tab": "\x1b[Z", esc: "\x1b", backspace: "\x7f", delete: "\x1b[3~", "page-up": "\x1b[5~", "page-down": "\x1b[6~" };
const MOVES: Partial<Record<Key, string>> = { up: "A", down: "B", right: "C", left: "D", home: "H", end: "F" };

/** `app`: the program asked for the other set of arrow keys (Screen.appCursor). */
export const keyText = (k: Key, app = false): string => FIXED[k] ?? `\x1b${app ? "O" : "["}${MOVES[k]!}`;

/** Ctrl with a character, or null where a terminal has none. */
export function ctrlText(ch: string): string | null {
  if (ch.length !== 1) return null;
  if (ch === " " || ch === "@") return "\0";
  if (ch === "?") return "\x7f";
  const p = ch.toUpperCase().charCodeAt(0);
  return p >= 65 && p <= 95 ? String.fromCharCode(p - 64) : null;
}

/** Longer than this a shell's own line input drops the end. */
export const LINE_MAX = 4000;
/**
 * Why a line can't go, or null. A line break would run what is before it, and a control character
 * is a key nobody pressed: both hide in pasted text.
 */
export function badLine(text: string): "break" | "control" | "long" | null {
  if (/[\r\n\u2028\u2029]/.test(text)) return "break";
  // Also the marks that turn text around, so what is sent is what was read.
  if (/[\0-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(text)) return "control";
  return text.length > LINE_MAX ? "long" : null;
}

/** What was typed when a field went from `was` to `now`: how many characters went off its end, and what came. */
export function typed(was: string, now: string): { back: number; text: string } {
  const a = [...was], b = [...now];
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return { back: a.length - i, text: b.slice(i).join("") };
}

/** So many typed letters stay in the field at most. */
export const FIELD_MAX = 40;
/** A field emptied by the app may still speak of its old text for this long. */
const EMPTYING_MS = 300;
export interface Typing {
  /** The field holds `now`: which keys was that? */
  change(now: string): { back: number; text: string };
  /** Backspace was pressed. True: the field had nothing left to take it from, so the key itself has to go. */
  backspace(): boolean;
  /** Forgets what was typed. The caller empties the field. */
  clear(): void;
}
/**
 * Keys out of a text field, for typing that leaves at once. The field is emptied often, so little
 * of what was typed stays in it, and that takes a moment to reach the real field: a letter typed
 * meanwhile comes with the old text in front, which must not be sent a second time.
 */
export function createTyping(clock: () => number = Date.now): Typing {
  let held = "", stale = "", until = 0, pressed = false, took = -1;
  return {
    change(now) {
      const old = clock() < until ? stale : "", back = pressed;
      stale = ""; pressed = false;
      if (old && back && old.startsWith(now)) { held = now; return { back: 0, text: "" }; }      // that Backspace went by itself
      const d = typed(old && now.length > old.length && now.startsWith(old) ? old : held, now);
      held = now;
      if (d.back) took = clock();
      return d;
    },
    // Some keyboards say Backspace after the text changed by it.
    backspace() { pressed = held === "" && clock() - took > 50; return pressed; },
    clear() { if (held) { stale = held; until = clock() + EMPTYING_MS; } held = ""; pressed = false; },
  };
}

/** Not every runtime has a TextEncoder. */
export function utf8(s: string): Uint8Array {
  const out: number[] = [];
  for (const c of s) {
    let p = c.codePointAt(0)!;
    if (p >= 0xd800 && p <= 0xdfff) p = 0xfffd;
    if (p < 0x80) out.push(p);
    else if (p < 0x800) out.push(0xc0 | (p >> 6), 0x80 | (p & 63));
    else if (p < 0x10000) out.push(0xe0 | (p >> 12), 0x80 | ((p >> 6) & 63), 0x80 | (p & 63));
    else out.push(0xf0 | (p >> 18), 0x80 | ((p >> 12) & 63), 0x80 | ((p >> 6) & 63), 0x80 | (p & 63));
  }
  return Uint8Array.from(out);
}
export function message(channel: number, text: string): Uint8Array {
  const body = utf8(text), out = new Uint8Array(body.length + 1);
  out[0] = channel;
  out.set(body, 1);
  return out;
}
