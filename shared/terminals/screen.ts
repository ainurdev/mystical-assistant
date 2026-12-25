/**
 * What a terminal's output looks like, as rows of plain styled text. No drawing, no platform.
 *
 * Output is data and stays that. It can move the cursor, colour and erase. It can't answer: a
 * program that asks for the cursor's place or the terminal's kind hears nothing, so nothing printed
 * ever turns into typing. Titles, links (OSC 8), the clipboard (OSC 52), pictures, window sizes and
 * bells are read past and dropped, and so are the marks that make text run backwards.
 *
 * Bounded: HISTORY rows above the screen, SIZE cells across, and a sequence that never ends holds on to
 * no text. It knows what TERM=xterm-256color programs use (shells, less, vim, htop).
 *
 * shortcut: a new width doesn't fold old rows again, they keep their length and the view wraps them;
 * and an emoji joined from several is drawn as its parts. xterm's headless core would do both, at the
 * price of a dependency. `Screen` is the whole surface to replace.
 */
import { SIZE } from "./wire.ts";

/** Rows kept above the screen. */
export const HISTORY = 2000;

/** A palette index (0 to 255), "#rrggbb", or null for the theme's own. */
export type Colour = number | string | null;
export interface Style { fg: Colour; bg: Colour; bold: boolean; dim: boolean; italic: boolean; underline: boolean; strike: boolean; inverse: boolean; hidden: boolean }
export interface Run { text: string; style: Style }
/** `key` stays with a row; the object is another one once its text changed. */
export interface Row { key: number; runs: readonly Run[] }
export interface Shot {
  rows: readonly Row[];
  /** `row` counts in `rows`, `col` in cells. Null: hidden. */
  cursor: { row: number; col: number } | null;
  /** A program has the whole screen (less, vim). There is no history then. */
  full: boolean;
}

const PLAIN: Style = Object.freeze({ fg: null, bg: null, bold: false, dim: false, italic: false, underline: false, strike: false, inverse: false, hidden: false });
interface Line { key: number; /** One cell each. "" is the right half of the one before. */ t: string[]; s: Style[]; seen: Row | null }
interface Pen { x: number; y: number; style: Style; g: [boolean, boolean]; shift: 0 | 1; origin: boolean }

const LINES: Record<string, string> = Object.fromEntries([..."`afgjklmnopqrstuvwxyz{|}~"].map((c, i) => [c, [..."◆▒°±┘┐┌└┼⎺⎻─⎼⎽├┤┴┬│≤≥π≠£·"][i]!]));
const WIDE: readonly (readonly [number, number])[] = [[0x1100, 0x115f], [0x231a, 0x231b], [0x23e9, 0x23ec], [0x25fd, 0x25fe], [0x2614, 0x2615], [0x2648, 0x2653], [0x26a1, 0x26a1], [0x26bd, 0x26be], [0x26c4, 0x26c5], [0x26d4, 0x26d4], [0x26ea, 0x26ea],
  [0x26f2, 0x26f5], [0x26fa, 0x26fd], [0x2705, 0x2705], [0x270a, 0x270b], [0x2728, 0x2728], [0x274c, 0x274e], [0x2753, 0x2757], [0x2795, 0x2797], [0x27b0, 0x27bf], [0x2b1b, 0x2b1c], [0x2b50, 0x2b55], [0x2e80, 0x303e], [0x3041, 0x33ff], [0x3400, 0x4dbf],
  [0x4e00, 0x9fff], [0xa000, 0xa4cf], [0xa960, 0xa97f], [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe30, 0xfe6f], [0xff00, 0xff60], [0xffe0, 0xffe6], [0x1f1e6, 0x1f1ff], [0x1f300, 0x1f64f], [0x1f680, 0x1f6ff], [0x1f900, 0x1f9ff], [0x1fa70, 0x1faff], [0x20000, 0x3fffd]];
/** Cells a character takes: 0 joins the one before, -1 is dropped. */
function widthOf(p: number, c: string): -1 | 0 | 1 | 2 {
  if (p < 0x300) return p === 0xad ? -1 : 1;
  if (p === 0x200e || p === 0x200f || (p >= 0x202a && p <= 0x202e) || (p >= 0x2066 && p <= 0x2069) || p === 0xfeff || p === 0x2028 || p === 0x2029 || (p >= 0xe0000 && p <= 0xe007f)) return -1;
  if (p === 0x200b || p === 0x200c || p === 0x200d || /\p{M}/u.test(c)) return 0;
  for (const [a, b] of WIDE) { if (p < a) break; if (p <= b) return 2; }
  return 1;
}
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.floor(n)));

export class Screen {
  cols: number;
  rows: number;
  /** The program wants the other arrow keys (keys.ts keyText). */
  appCursor = false;
  private history: Line[] = [];
  private lines: Line[];
  /** The other screen's rows while a program has the whole one. */
  private under: { lines: Line[]; pen: Pen } | null = null;
  private pen: Pen;
  private saved: Pen | null = null;
  private top = 0;
  private bottom: number;
  private wraps = true;
  private inserts = false;
  private shown = true;
  private last = "";
  private keys = 0;
  private state: "text" | "esc" | "csi" | "charset" | "string" | "string-esc" | "skip" = "text";
  private args = "";
  private slot: 0 | 1 = 0;
  private need = 0;
  private point = 0;
  private least = 0;
  private made: Shot | null = null;

  constructor(cols: number, rows: number) {
    this.cols = clamp(cols, ...SIZE.cols);
    this.rows = clamp(rows, ...SIZE.rows);
    this.bottom = this.rows - 1;
    this.lines = Array.from({ length: this.rows }, () => this.blank());
    this.pen = this.fresh();
  }

  write(bytes: Uint8Array): void {
    this.made = null;
    for (const b of bytes) {
      // UTF-8, by hand: a character may be cut between two messages.
      if (this.need) {
        if ((b & 0xc0) === 0x80) {
          this.point = (this.point << 6) | (b & 63);
          if (!--this.need) this.take(this.point < this.least || this.point > 0x10ffff || (this.point >= 0xd800 && this.point <= 0xdfff) ? 0xfffd : this.point);
          continue;
        }
        this.need = 0;
        this.take(0xfffd);
      }
      if (b < 0x80) this.take(b);
      else if (b >= 0xc2 && b < 0xe0) { this.need = 1; this.point = b & 31; this.least = 0x80; }
      else if (b >= 0xe0 && b < 0xf0) { this.need = 2; this.point = b & 15; this.least = 0x800; }
      else if (b >= 0xf0 && b < 0xf5) { this.need = 3; this.point = b & 7; this.least = 0x10000; }
      else this.take(0xfffd);
    }
  }

  resize(cols: number, rows: number): void {
    const c = clamp(cols, ...SIZE.cols), r = clamp(rows, ...SIZE.rows);
    if (c === this.cols && r === this.rows) return;
    this.made = null;
    this.cols = c;
    const fit = (lines: Line[], pen: Pen, main: boolean) => {
      while (lines.length > r) {
        // Empty rows under the cursor go first, then the top ones move up into the history.
        if (lines.length - 1 > pen.y && lines.at(-1)!.t.every((x) => x === " ")) lines.pop();
        else { const l = lines.shift()!; if (main) this.keep(l); pen.y--; }
      }
      while (lines.length < r) {
        const l = main ? this.history.pop() : undefined;
        if (l) { lines.unshift(l); pen.y++; } else lines.push(this.blank());
      }
      for (const l of lines) this.pad(l);
      pen.x = clamp(pen.x, 0, c - 1);
      pen.y = clamp(pen.y, 0, r - 1);
    };
    this.rows = r;
    if (this.under) { fit(this.under.lines, this.under.pen, true); fit(this.lines, this.pen, false); } else fit(this.lines, this.pen, true);
    this.top = 0;
    this.bottom = r - 1;
  }

  /** The same object until something changed. */
  shot(): Shot {
    if (this.made) return this.made;
    const all = this.under ? this.lines : [...this.history, ...this.lines];
    return this.made = { rows: all.map(rowOf), full: !!this.under, cursor: this.shown ? { row: all.length - this.lines.length + this.pen.y, col: Math.min(this.pen.x, this.cols - 1) } : null };
  }

  // ── Rows ───────────────────────────────────────────────────────────────────

  private blank(): Line {
    const bg = this.pen?.style.bg ?? null, s = bg === null ? PLAIN : { ...PLAIN, bg };
    return { key: ++this.keys, t: new Array<string>(this.cols).fill(" "), s: new Array<Style>(this.cols).fill(s), seen: null };
  }
  private pad(l: Line): void {
    if (l.t.length < this.cols) l.seen = null;
    while (l.t.length < this.cols) { l.t.push(" "); l.s.push(PLAIN); }
  }
  private keep(l: Line): void {
    this.history.push(l);
    // In lumps: taking one off the front for each new row would copy the lot each time.
    if (this.history.length > HISTORY + 200) this.history.splice(0, this.history.length - HISTORY);
  }
  private line(y = this.pen.y): Line { const l = this.lines[y]!; l.seen = null; return l; }
  private wipe(y: number, from: number, to: number): void {
    const l = this.line(y), s = this.pen.style.bg === null ? PLAIN : { ...PLAIN, bg: this.pen.style.bg };
    if (from > 0 && l.t[from] === "") l.t[from - 1] = " ";
    if (l.t[to] === "") l.t[to] = " ";
    for (let x = from; x < to && x < l.t.length; x++) { l.t[x] = " "; l.s[x] = s; }
    // Cells past the edge are left from a wider time.
    if (to >= this.cols) { l.t.length = this.cols; l.s.length = this.cols; }
  }
  private up(n: number, from = this.top): void {
    for (let i = Math.min(n, this.bottom - from + 1); i > 0; i--) {
      const l = this.lines.splice(from, 1)[0]!;
      if (from === 0 && this.top === 0 && !this.under) this.keep(l);
      this.lines.splice(this.bottom, 0, this.blank());
    }
  }
  private down(n: number, from = this.top): void {
    for (let i = Math.min(n, this.bottom - from + 1); i > 0; i--) { this.lines.splice(this.bottom, 1); this.lines.splice(from, 0, this.blank()); }
  }
  private feed(): void {
    if (this.pen.y === this.bottom) this.up(1);
    else if (this.pen.y < this.rows - 1) this.pen.y++;
  }
  private go(x: number, y: number): void {
    const o = this.pen.origin;
    this.pen.x = clamp(x, 0, this.cols - 1);
    this.pen.y = clamp(o ? y + this.top : y, o ? this.top : 0, o ? this.bottom : this.rows - 1);
  }
  private fresh(): Pen { return { x: 0, y: 0, style: PLAIN, g: [false, false], shift: 0, origin: false }; }
  private alt(on: boolean): void {
    if (on === !!this.under) return;
    if (on) {
      this.under = { lines: this.lines, pen: { ...this.pen } };
      this.lines = Array.from({ length: this.rows }, () => this.blank());
    } else {
      this.lines = this.under!.lines;
      this.pen = this.under!.pen;
      this.under = null;
    }
    this.top = 0;
    this.bottom = this.rows - 1;
  }

  // ── Characters ─────────────────────────────────────────────────────────────

  private put(c: string, p: number): void {
    const w = widthOf(p, c), pen = this.pen;
    if (w < 0) return;
    if (w === 0) {
      let x = Math.min(pen.x, this.cols) - 1;
      const l = this.line();
      if (x > 0 && l.t[x] === "") x--;
      // A few marks are a letter. A pile of them is somebody's joke.
      if (x >= 0 && l.t[x]!.length < 12) l.t[x] += c;
      return;
    }
    if (pen.x + w > this.cols) {
      if (this.wraps) { pen.x = 0; this.feed(); } else pen.x = this.cols - w;
      if (pen.x < 0) return;
    }
    if (this.inserts) this.shove(w);
    const l = this.line();
    if (l.t[pen.x] === "" && pen.x > 0) l.t[pen.x - 1] = " ";
    if (l.t[pen.x + w] === "") l.t[pen.x + w] = " ";
    l.t[pen.x] = c;
    l.s[pen.x] = pen.style;
    if (w === 2) { l.t[pen.x + 1] = ""; l.s[pen.x + 1] = pen.style; }
    pen.x += w;               // may stand past the edge: the next character wraps
    this.last = c;
  }
  private shove(n: number): void {
    const l = this.line(), x = Math.min(this.pen.x, this.cols - 1), k = Math.min(n, this.cols - x), s = this.blank();
    l.t.length = l.s.length = this.cols;
    l.t.splice(x, 0, ...s.t.slice(0, k)); l.s.splice(x, 0, ...s.s.slice(0, k));
    l.t.length = l.s.length = this.cols;
  }

  private take(p: number): void {
    if (p === 0x18 || p === 0x1a) { this.state = "text"; return; }
    if (p === 0x1b) { this.state = this.state === "string" ? "string-esc" : "esc"; return; }
    switch (this.state) {
      case "text":
        if (p < 0x20) return this.control(p);
        if (p < 0x7f || p >= 0xa0) { const c = String.fromCodePoint(p); this.put(this.pen.g[this.pen.shift] ? LINES[c] ?? c : c, p); }
        return;
      case "string": if (p === 0x07) this.state = "text"; return;
      case "string-esc":
        if (p === 0x5c) { this.state = "text"; return; }
        this.state = "esc";
        return this.escape(p);
      case "esc": return p < 0x20 ? this.control(p) : this.escape(p);
      case "charset":
        this.pen.g[this.slot] = p === 0x30;
        this.state = "text";
        return;
      case "skip": this.state = "text"; return;
      case "csi":
        if (p < 0x20) return this.control(p);
        if (p < 0x40) { if (this.args.length < 256) this.args += String.fromCharCode(p); return; }
        this.state = "text";
        if (p < 0x7f && this.args.length < 256) this.csi(String.fromCharCode(p), this.args);
    }
  }

  private control(p: number): void {
    const { pen } = this;
    if (p === 0x08) pen.x = Math.max(0, Math.min(pen.x, this.cols - 1) - 1);
    else if (p === 0x09) pen.x = Math.min(this.cols - 1, (Math.floor(pen.x / 8) + 1) * 8);
    else if (p >= 0x0a && p <= 0x0c) this.feed();
    else if (p === 0x0d) pen.x = 0;
    else if (p === 0x0e) pen.shift = 1;
    else if (p === 0x0f) pen.shift = 0;
  }

  private escape(p: number): void {
    const c = String.fromCharCode(p);
    this.state = "text";
    switch (c) {
      case "[": this.state = "csi"; this.args = ""; return;
      // OSC, DCS, SOS, PM, APC: titles, links, the clipboard, pictures. Read past.
      case "]": case "P": case "X": case "^": case "_": this.state = "string"; return;
      case "(": case ")": this.state = "charset"; this.slot = c === "(" ? 0 : 1; return;
      case "*": case "+": case "-": case ".": case "/": case "#": case "%": case " ": this.state = "skip"; return;
      case "7": this.saved = copy(this.pen); return;
      case "8": this.restore(); return;
      case "D": return this.feed();
      case "E": this.pen.x = 0; return this.feed();
      case "M": if (this.pen.y === this.top) this.down(1); else if (this.pen.y > 0) this.pen.y--; return;
      case "c": return this.reset();
    }
  }
  private restore(): void { const { x, y, ...rest } = this.saved ?? this.fresh(); this.pen = { ...rest, g: [...rest.g], x: clamp(x, 0, this.cols - 1), y: clamp(y, 0, this.rows - 1) }; }
  private reset(): void {
    this.alt(false);
    this.pen = this.fresh();
    this.saved = null;
    this.lines = Array.from({ length: this.rows }, () => this.blank());
    this.appCursor = this.inserts = false;
    this.wraps = this.shown = true;
    this.top = 0;
    this.bottom = this.rows - 1;
  }

  private csi(f: string, args: string): void {
    const mark = /^[<=>?]/.exec(args)?.[0] ?? "", own = args.slice(mark.length);
    if (/[^0-9;:]/.test(own)) { if (f === "p" && own === "!") { this.appCursor = this.inserts = false; this.wraps = this.shown = true; this.pen.style = PLAIN; } return; }
    if (mark && !(mark === "?" && "hlJK".includes(f))) return;
    const n = own.split(";").slice(0, 32).map((x) => Math.min(Number(x.split(":")[0]) || 0, 9999)), a = Math.max(1, n[0]!), { pen } = this;
    const x = Math.min(pen.x, this.cols - 1);
    // Up and down stop at the scrolled part's edge when they start inside it.
    const roof = pen.y >= this.top ? this.top : 0, floor = pen.y <= this.bottom ? this.bottom : this.rows - 1;
    switch (f) {
      case "A": pen.x = x; pen.y = Math.max(roof, pen.y - a); return;
      case "B": case "e": pen.x = x; pen.y = Math.min(floor, pen.y + a); return;
      case "C": case "a": pen.x = Math.min(this.cols - 1, x + a); return;
      case "D": pen.x = Math.max(0, x - a); return;
      case "E": pen.x = 0; pen.y = Math.min(floor, pen.y + a); return;
      case "F": pen.x = 0; pen.y = Math.max(roof, pen.y - a); return;
      case "G": case "`": pen.x = clamp(a - 1, 0, this.cols - 1); return;
      case "H": case "f": return this.go(Math.max(1, n[1] ?? 1) - 1, a - 1);
      case "I": for (let i = 0; i < a && pen.x < this.cols - 1; i++) this.control(9); return;
      case "Z": pen.x = Math.max(0, (Math.ceil(x / 8) - a) * 8); return;
      case "d": return this.go(x, a - 1);
      case "J":
        if (n[0] === 3) { this.history = []; return; }
        if (n[0] === 2) { for (let y = 0; y < this.rows; y++) this.wipe(y, 0, this.cols); return; }
        if (n[0] === 1) { for (let y = 0; y < pen.y; y++) this.wipe(y, 0, this.cols); return this.wipe(pen.y, 0, x + 1); }
        this.wipe(pen.y, x, this.cols);
        for (let y = pen.y + 1; y < this.rows; y++) this.wipe(y, 0, this.cols);
        return;
      case "K": return this.wipe(pen.y, n[0] ? 0 : x, n[0] === 1 ? x + 1 : this.cols);
      case "L": if (pen.y >= this.top && pen.y <= this.bottom) { this.down(a, pen.y); pen.x = 0; } return;
      case "M": if (pen.y >= this.top && pen.y <= this.bottom) { this.cut(a); pen.x = 0; } return;
      case "S": return this.up(a);
      case "T": return this.down(a);
      case "@": pen.x = x; return this.shove(a);
      case "P": {
        const l = this.line(), k = Math.min(a, this.cols - x), e = this.blank();
        l.t.length = l.s.length = this.cols;
        l.t.splice(x, k); l.s.splice(x, k);
        l.t.push(...e.t.slice(0, k)); l.s.push(...e.s.slice(0, k));
        return;
      }
      case "X": return this.wipe(pen.y, x, Math.min(this.cols, x + a));
      case "b": if (this.last) for (let i = Math.min(a, this.cols * this.rows); i > 0; i--) this.put(this.last, this.last.codePointAt(0)!); return;
      case "m": return this.sgr(own);
      case "r": {
        const t = a - 1, b = Math.min(n[1] || this.rows, this.rows) - 1;
        if (t < b) { this.top = t; this.bottom = b; this.go(0, 0); }
        return;
      }
      case "s": this.saved = copy(pen); return;
      case "u": return this.restore();
      case "h": case "l": for (const m of n) this.mode(mark, m, f === "h"); return;
      // Anything else, the questions (n, c, x, t) among them, gets no answer.
    }
  }
  /** Rows taken out at the cursor aren't history, also not at the top. */
  private cut(n: number): void {
    for (let i = Math.min(n, this.bottom - this.pen.y + 1); i > 0; i--) { this.lines.splice(this.pen.y, 1); this.lines.splice(this.bottom, 0, this.blank()); }
  }
  private mode(mark: string, m: number, on: boolean): void {
    if (!mark) { if (m === 4) this.inserts = on; return; }
    switch (m) {
      case 1: this.appCursor = on; return;
      case 6: this.pen.origin = on; return this.go(0, 0);
      case 7: this.wraps = on; return;
      case 25: this.shown = on; return;
      case 47: case 1047: case 1049: return this.alt(on);
    }
  }

  private sgr(own: string): void {
    const s: Style = { ...this.pen.style }, parts = own.split(";").slice(0, 64);
    for (let i = 0; i < parts.length; i++) {
      const sub = parts[i]!.split(":"), p = Number(sub[0]) || 0;
      if (p === 38 || p === 48 || p === 58) {
        // 38:2::r:g:b and 38:5:n in one, or 38;2;r;g;b and 38;5;n over several.
        const all = sub.length > 1 ? sub : parts.slice(i), kind = Number(all[1]), at = sub.length > 1 && kind === 2 && all.length > 5 ? 3 : 2;
        const num = (k: number) => Math.min(255, Number(all[k]) || 0);
        const c: Colour = kind === 5 ? num(2) : kind === 2 ? `#${[0, 1, 2].map((k) => num(at + k).toString(16).padStart(2, "0")).join("")}` : null;
        if (sub.length === 1) i += kind === 5 ? 2 : kind === 2 ? 4 : 1;
        if (p === 38) s.fg = c; else if (p === 48) s.bg = c;
        continue;
      }
      if (p === 0) Object.assign(s, PLAIN);
      else if (p === 1) s.bold = true;
      else if (p === 2) s.dim = true;
      else if (p === 3) s.italic = true;
      else if (p === 4) s.underline = sub[1] !== "0";
      else if (p === 7) s.inverse = true;
      else if (p === 8) s.hidden = true;
      else if (p === 9) s.strike = true;
      else if (p === 21) s.underline = true;
      else if (p === 22) s.bold = s.dim = false;
      else if (p === 23) s.italic = false;
      else if (p === 24) s.underline = false;
      else if (p === 27) s.inverse = false;
      else if (p === 28) s.hidden = false;
      else if (p === 29) s.strike = false;
      else if (p >= 30 && p <= 37) s.fg = p - 30;
      else if (p === 39) s.fg = null;
      else if (p >= 40 && p <= 47) s.bg = p - 40;
      else if (p === 49) s.bg = null;
      else if (p >= 90 && p <= 97) s.fg = p - 82;
      else if (p >= 100 && p <= 107) s.bg = p - 92;
    }
    this.pen.style = s;
  }
}

const copy = (p: Pen): Pen => ({ ...p, g: [...p.g] });
export const sameStyle = (a: Style, b: Style): boolean => a === b || (Object.keys(PLAIN) as (keyof Style)[]).every((k) => a[k] === b[k]);
/** Runs of one style, without the plain spaces at the end. */
function rowOf(l: Line): Row {
  if (l.seen) return l.seen;
  let end = l.t.length;
  while (end && l.t[end - 1] === " " && l.s[end - 1]!.bg === null && !l.s[end - 1]!.inverse) end--;
  const runs: Run[] = [];
  for (let x = 0; x < end; x++) {
    const last = runs.at(-1), s = l.s[x]!;
    if (last && sameStyle(last.style, s)) last.text += l.t[x]!; else runs.push({ text: l.t[x]!, style: s });
  }
  return l.seen = { key: l.key, runs };
}
/** A row's text. */
export const textOf = (r: Row): string => r.runs.map((x) => (x.style.hidden ? " ".repeat(x.text.length) : x.text)).join("");

/** A row with its cursor cell on its own, for drawing. `col` counts cells. */
export function atCursor(r: Row, col: number): { before: Run[]; cell: Run; after: Run[] } {
  const before: Run[] = [], after: Run[] = [];
  let cell: Run | null = null, x = 0;
  for (const run of r.runs) {
    if (cell) { after.push(run); continue; }
    let i = 0;
    const cells = [...split(run.text)];
    for (; i < cells.length; i++) { const w = cellsIn(cells[i]!); if (x + w > col) break; x += w; }
    if (i === cells.length) { before.push(run); continue; }
    if (i) before.push({ ...run, text: cells.slice(0, i).join("") });
    cell = { ...run, text: cells[i]! };
    if (i + 1 < cells.length) after.push({ ...run, text: cells.slice(i + 1).join("") });
  }
  if (!cell) {
    if (x < col) before.push({ text: " ".repeat(col - x), style: PLAIN });
    cell = { text: " ", style: PLAIN };
  }
  return { before, cell, after };
}
/** Characters with the marks that join them. */
function* split(s: string): Generator<string> {
  let c = "";
  for (const ch of s) { if (c && widthOf(ch.codePointAt(0)!, ch) === 0) c += ch; else { if (c) yield c; c = ch; } }
  if (c) yield c;
}
const cellsIn = (c: string): number => Math.max(1, widthOf(c.codePointAt(0)!, String.fromCodePoint(c.codePointAt(0)!)));
