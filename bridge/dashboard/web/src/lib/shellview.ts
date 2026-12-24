/* A shell command, laid out to be read before you allow it (components/CommandView).
   The one rule: nothing here changes the command. rows() cuts it into lines and colours
   the pieces, and the pieces put back together are the command, character for character
   (joined() and its check). A long line is only ever broken after an operator (`&&`, `|`,
   `;`), where the shell takes a newline too, so even a hand-made selection still means
   the same. When the scan isn't sure what it reads (an unclosed quote, a `case` arm, a
   heredoc with no end), it breaks nothing.

   Why not the editor's grammars (lib/hl): they colour but don't say where a command may
   break, and the Mini App keeps them out of its bundle (its lib/codetok.ts). The classes
   are the same tok-* ones, so the colours match.

   bridge/miniapp/web/src/lib/shellview.ts is a copy of this file; shellview.check.ts
   holds the two together. */

export type Tok = { text: string; cls: string };
/** `n`: the line of the command this row starts, null for the rest of a line broken to fit. */
export type Row = { n: number | null; toks: Tok[]; /** how far in its line starts, in characters (a tab is 4) */ in: number };

/** A line longer than this is broken at its operators. */
const FITS = 72;
/** Past this it's a payload, not a line of thought: shown plain. */
const MAX = 200_000;
const DEEP = 40;

type Mark = { from: number; to: number; cls: string };

const KEYWORD = /^(?:if|then|else|elif|fi|for|while|until|do|done|case|esac|in|function|select|time|!|\{|\}|\[\[|\]\])$/;
/** After these a command's name follows; after the others, a word. */
const LEADS = /^(?:if|then|else|elif|while|until|do|time|!|\{)$/;
const REDIRECT = /<<<|<<-?|<>|<&|<\(|>\(|>>|>&|>\||<|>/y;
const OPERATOR = /;;&|;;|;&|&>>|&>|&&|\|\||\|&|&|\||;/y;
const VARIABLE = /\$(?:[A-Za-z_]\w*|[0-9@*#?$!-])/y;

const at = (re: RegExp, src: string, i: number) => { re.lastIndex = i; return re.exec(src)?.[0] ?? ""; };

/** Colours, and the places a long line may be broken; no breaks when unsure. */
export function scan(src: string): { marks: Mark[]; breaks: number[] } {
  const marks: Mark[] = [];
  const breaks: number[] = [];
  const n = src.length;
  let ok = true;
  const mark = (from: number, to: number, cls: string) => { if (to > from) marks.push({ from, to, cls }); };
  const lost = () => { ok = false; return n; };

  /** Commands up to `close` (")", "`" or the end). */
  function code(i: number, close: string, depth: number): number {
    if (depth > DEEP) return lost();
    let lead = true;
    let group = 0;   // inside { … }: a line reads better with those kept together
    let docs: { tag: string; tabs: boolean }[] = [];
    while (i < n) {
      const c = src[i];
      if (close && c === close) return i + 1;
      if (c === "\n") {
        i++;
        for (const d of docs) i = body(i, d);
        docs = [];
        lead = true;
      } else if (c === " " || c === "\t" || c === "\r") i++;
      else if (c === "\\" && src[i + 1] === "\n") i += 2;
      else if (c === "#") {
        const e = src.indexOf("\n", i);
        mark(i, e < 0 ? n : e, "tok-comment");
        i = e < 0 ? n : e;
      } else if (c === "(") {
        mark(i, i + 1, "tok-operator");
        i = src[i + 1] === "(" ? parens(i) : code(i + 1, ")", depth + 1);
        mark(i - 1, i, "tok-operator");
        lead = true;
      } else if (c === ")") { ok = false; mark(i, i + 1, "tok-operator"); i++; lead = true; }
      else if (c === "<" || (c === ">")) {
        const op = at(REDIRECT, src, i);
        mark(i, i + op.length, "tok-operator");
        i += op.length;
        if (op.endsWith("(")) i = code(i, ")", depth + 1);
        else if (op === "<<" || op === "<<-") {
          while (src[i] === " " || src[i] === "\t") i++;
          const from = i;
          i = word(i, close, depth, "tok-keyword");
          docs.push({ tag: src.slice(from, i).replace(/['"\\]/g, ""), tabs: op === "<<-" });
        } else if (op === ">&" || op === "<&") { while (/[\d-]/.test(src[i] ?? "")) i++; }
      } else if (c === "&" || c === "|" || c === ";") {
        const op = at(OPERATOR, src, i);
        mark(i, i + op.length, "tok-operator");
        i += op.length;
        if (op.startsWith("&>")) continue;
        lead = true;
        if (!close && !group && op !== "&") {
          let to = i;
          while (src[to] === " " || src[to] === "\t") to++;
          if (to < n && !/[\n#\\]/.test(src[to])) breaks.push(to);
        }
      } else {
        const from = i;
        i = word(i, close, depth, null);
        if (i === from) { i++; continue; }
        const w = src.slice(from, i);
        const kw: boolean = lead && KEYWORD.test(w);
        const set: boolean = lead && /^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/.test(w);
        mark(from, i, kw ? "tok-keyword" : set ? "tok-propertyName" : lead ? "tok-command" : w[0] === "-" ? "tok-flag" : "");
        if (kw && w === "{") group++;
        if (kw && w === "}") group = Math.max(0, group - 1);
        lead = kw ? LEADS.test(w) : set;
      }
    }
    return close ? lost() : n;
  }

  /** One word, quotes and expansions included; `cls` colours it whole (a heredoc's tag). */
  function word(i: number, close: string, depth: number, cls: string | null): number {
    const from = i;
    while (i < n) {
      const c = src[i];
      if (/[\s;&|<>()]/.test(c) || (c === "`" && close === "`")) break;
      if (c === "\\") i = Math.min(n, i + 2);
      else if (c === "'") i = single(i);
      else if (c === '"') i = double(i, depth);
      else if (c === "$" && src[i + 1] === "'") i = ansi(i);
      else if (c === "$") i = dollar(i, depth);
      else if (c === "`") i = tick(i, depth);
      else i++;
    }
    if (cls) mark(from, i, cls);
    return i;
  }
  function single(i: number): number {
    const e = src.indexOf("'", i + 1);
    mark(i, e < 0 ? n : e + 1, "tok-string");
    return e < 0 ? lost() : e + 1;
  }
  function ansi(i: number): number {
    let e = i + 2;
    while (e < n && src[e] !== "'") e += src[e] === "\\" ? 2 : 1;
    mark(i, Math.min(n, e + 1), "tok-string");
    return e < n ? e + 1 : lost();
  }
  function double(i: number, depth: number): number {
    let from = i++;
    while (i < n) {
      const c = src[i];
      if (c === '"') { mark(from, i + 1, "tok-string"); return i + 1; }
      if (c === "\\") i += 2;
      else if (c === "$" || c === "`") {
        mark(from, i, "tok-string");
        const was = i;
        i = c === "$" ? dollar(i, depth) : tick(i, depth);
        from = i === was + 1 && c === "$" ? was : i;
      } else i++;
    }
    mark(from, n, "tok-string");
    return lost();
  }
  function tick(i: number, depth: number): number {
    mark(i, i + 1, "tok-operator");
    const e = code(i + 1, "`", depth + 1);
    mark(e - 1, e, "tok-operator");
    return e;
  }
  function dollar(i: number, depth: number): number {
    if (src.startsWith("$((", i)) { const e = parens(i + 1); mark(i, e, "tok-number"); return e; }
    if (src[i + 1] === "(") {
      mark(i, i + 2, "tok-operator");
      const e = code(i + 2, ")", depth + 1);
      mark(e - 1, e, "tok-operator");
      return e;
    }
    if (src[i + 1] === "{") {
      let deep = 0;
      let e = i + 1;
      for (; e < n; e++) {
        if (src[e] === "\\") e++;
        else if (src[e] === "{") deep++;
        else if (src[e] === "}" && --deep === 0) break;
      }
      mark(i, Math.min(n, e + 1), "tok-variableName");
      return e < n ? e + 1 : lost();
    }
    const v = at(VARIABLE, src, i);
    mark(i, i + v.length, "tok-variableName");
    return i + (v.length || 1);
  }
  /** Arithmetic: to the paren that closes the one at `i`. */
  function parens(i: number): number {
    for (let deep = 0; i < n; i++) {
      if (src[i] === "(") deep++;
      else if (src[i] === ")" && --deep === 0) return i + 1;
    }
    return lost();
  }
  /** A heredoc's text, to its closing tag. */
  function body(i: number, d: { tag: string; tabs: boolean }): number {
    const from = i;
    while (i < n) {
      const nl = src.indexOf("\n", i);
      const e = nl < 0 ? n : nl;
      const line = src.slice(i, e);
      if ((d.tabs ? line.replace(/^\t+/, "") : line) === d.tag) {
        mark(from, i, "tok-string");
        mark(i, e, "tok-keyword");
        return Math.min(n, e + 1);
      }
      i = e + 1;
    }
    mark(from, n, "tok-string");
    return lost();
  }

  code(0, "", 0);
  // Quotes and expansions sit inside their word, and are marked before it: the smaller piece wins.
  return { marks, breaks: ok ? breaks : [] };
}

/** The command as rows. `fit`: break long lines at their operators; else its own lines only. */
export function rows(src: string, fit = true): Row[] {
  const plain = src.length > MAX;
  const { marks, breaks } = plain ? { marks: [], breaks: [] } : scan(src);
  // Later marks are the wider ones (a word after its parts), so paint them first.
  const cls: string[] = [];
  const cuts = new Set<number>([0, src.length]);
  for (const m of [...marks].reverse()) {
    cuts.add(m.from); cuts.add(m.to);
    for (let i = m.from; i < m.to; i++) if (m.cls || cls[i] === undefined) cls[i] = m.cls;
  }
  const out: Row[] = [];
  let from = 0;
  let b = 0;
  src.split("\n").forEach((line, k) => {
    const end = from + line.length;
    const stops: number[] = [];
    while (b < breaks.length && breaks[b] < end) { if (fit && line.length > FITS && breaks[b] > from) stops.push(breaks[b]); b++; }
    let s = from;
    const lead = /^[ \t]*/.exec(line)![0].replace(/\t/g, "    ").length;
    for (const e of [...stops, end]) { out.push({ n: s === from ? k + 1 : null, toks: toks(s, e), in: lead }); s = e; }
    from = end + 1;
  });
  return out;

  function toks(s: number, e: number): Tok[] {
    const got: Tok[] = [];
    let at = s;
    for (let i = s + 1; i <= e; i++) {
      if (i < e && (cls[i] ?? "") === (cls[at] ?? "")) continue;
      if (i > at) got.push({ text: src.slice(at, i), cls: cls[at] ?? "" });
      at = i;
    }
    return got;
  }
}

/** The command the rows were made from. */
export const joined = (rs: Row[]) =>
  rs.map((r, i) => (i && r.n !== null ? "\n" : "") + r.toks.map((t) => t.text).join("")).join("");

// Characters that draw as nothing, as a space, or that turn the text around: on a card you
// approve by reading, each is drawn as its code instead.
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u00a0\u00ad\u115f\u1160\u180e\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\u3164\ufe00-\ufe0f\ufeff\uffa0]/g;

/** `text` in pieces, the unseen characters apart: ["ls ", {code: "U+202E"}, "x"]. */
export function seen(text: string): (string | { code: string })[] {
  const out: (string | { code: string })[] = [];
  let from = 0;
  for (const m of text.matchAll(UNSEEN)) {
    if (m.index! > from) out.push(text.slice(from, m.index));
    out.push({ code: `U+${m[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}` });
    from = m.index! + 1;
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

/** What bridge/askcmd.py knows about a card's command, beside the text. */
export interface CommandMeta {
  complete: boolean; digest: string;
  cwd?: string; reason?: string; ask?: string; masked?: boolean; argv?: boolean;
  /** An explanation of it is being worked out, or is there (lib/cmdexplain). */
  explain?: boolean;
}
export interface Command extends CommandMeta { text: string }
/** Which waiting card a command is on: the three ids askcmd.find takes. A request's id alone
 *  isn't one (each Codex turn counts from `cx-1`). */
export interface CommandOf { session: string | null; job: string; request: string }

/** The command a card asks about, or null when it isn't about one. A card from before
 *  `cmd` (a stored chat, an older bridge) is read by what it could hold: its text was
 *  cut at a known length, so one at that length isn't claimed whole. */
export function commandOf(c: {
  tool_name?: string; request_id?: string; summary?: string; detail?: string;
  cmd?: CommandMeta; input?: Record<string, unknown>;
}): Command | null {
  const summary = c.summary ?? "";
  if (c.cmd) return { ...c.cmd, text: c.detail || summary };
  const id = c.request_id ?? "";
  // An ACP agent's card is named by the call's title, which makes nothing a command.
  if (c.tool_name !== "Bash" || id.startsWith("acp-")) return null;
  const old = (text: string, complete: boolean, reason?: string) => ({ text, complete, digest: "", reason });
  if (typeof c.input?.command === "string" && c.input.command)
    return old(c.input.command, c.input.command.length < (id.startsWith("gw-") ? 2000 : 4000));
  // A git level's ask kept its reason where the command goes, and 200 characters of the command.
  if (id.startsWith("gw-")) return old(summary, summary.length < 200, c.detail);
  // Codex's summary was the reason when it sent no command: nothing says which it is.
  if (id.startsWith("cx-")) return old(summary, false);
  return c.detail ? old(c.detail, c.detail.length < 16000) : old(summary, summary.length <= 120);
}

/** Whether a card may be a command with nothing on it to say so: an ACP agent's, which
 *  bridge/askcmd.py settles (`unclear`) while the call's input is known. A stored card from
 *  before that kept only its title, so it can't be told. */
export const isUnclear = (c: { request_id?: string; cmd?: CommandMeta; unclear?: boolean }): boolean =>
  !c.cmd && !!c.request_id?.startsWith("acp-") && c.unclear !== false;
