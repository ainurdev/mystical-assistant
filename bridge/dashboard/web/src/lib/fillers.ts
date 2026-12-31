/* Leaves hesitation sounds (uh, um, er, hmm) out of dictated text. The page's copy of
   bridge/fillers.py, whose docstring says what the rules are and why there are two; both pass
   bridge/dashboard/web/src/lib/fillers.cases.json. Imports nothing, so the phone app can take it as it is. */

const SOUND = /(^|[\s—–])(uh+m*|hm+|ehm+|um+|er|erm+)(?=([,.;:!?…]*)(?:[\s—–]|$))/gi;
const ENGLISH_ONLY = /^(?:um+|er|erm+)$/i;
// \b is ASCII-only here and not in Python, so the edges are spelled out.
const whole = (words: string) => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${words})(?![\\p{L}\\p{N}_])`, "iu");
const ENGLISH = whole("the|this|that|with|please|you|would|should|what|which|it|my|your|from|when|where|how|and|i'm|it's|let's|don't|not|are|can|could|does|they|she|but|because|about|there|here|then|now|some|new|same|add|fix|make|use|need|want|think|look|show|yes");
const OTHER = whole("und|der|das|nicht|ist|ich|wir|zu|het|een|niet|ik|voor|não|uma|para|dois|og|ikke|jeg|och|inte|jag|det|som|að|það");
const OPEN = /(?<![\p{L}\p{N}_])(?:for|to|the|a|an|of|with|from|at|into|and|or|but|if|because|than|my|your|our|their|its|i|we|they|be|via|per|please)$/iu;
const SEPS = /(?:[\s,—–]|(?<=\s)-)+$/;
const LEAD = /^\s*(?:[—–]\s*|-\s+)?/;
const NAME = /^\s+(?:[A-Z](?![\s'’])|[ae]l-)/;
const PLAIN = /^\p{L}+(?=$|[\s,;:!?]|'|’|\.(?:\s|$))/u;

/** `chosen` is the language setting, `heard` what the service detected. */
export function english(text: string, chosen = "auto", heard?: string | null): boolean {
  if (chosen && chosen !== "auto" && chosen !== "mixed") return chosen === "en";
  if ((heard && !["en", "eng"].includes(heard.toLowerCase().split("-")[0])) || OTHER.test(text)) return false;
  // Nothing but sounds is no message in any language, short of one that was named.
  return !!heard || ENGLISH.test(text) || !text.replace(SOUND, "").replace(/[\s,.;:!…—–]/g, "");
}

/** Whether an edited transcript is still what was said (follows() in bridge/fillers.py). */
export function follows(said: string, edited: string): boolean {
  const [a, b] = [said, edited].map((t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""));
  if (!b || b.length > a.length * 1.3 + 10 || (a.length > 40 && b.length < a.length * 0.25)) return false;
  if (b.length < 4) return true;
  let same = 0;
  for (let i = 0; i < b.length - 1; i++) if (a.includes(b.slice(i, i + 2))) same++;
  return same / (b.length - 1) >= 0.65;
}

const isUpper = (c: string) => c !== c.toLowerCase();

function keep(before: string, word: string, marks: string, after: string, en: boolean): boolean {
  if (word.slice(1) !== word.slice(1).toLowerCase() || (before.split("`").length - 1) % 2) return true;
  if (/^[,\s]*(?:huh|oh)\b/i.test(marks + after) || /\bmm+\s$/i.test(before)) return true;     // "uh huh", "uh oh", "mm hmm"
  if (/^\s+[=+*/<>|&(){}[\]\\]/.test(after)) return true;
  if (!ENGLISH_ONLY.test(word)) return /^h/i.test(word) && /\d\s$/.test(before);
  return !en || /\d\s$/.test(before) || (isUpper(word[0]) && !marks && NAME.test(after));
}

/** `text` without its hesitation sounds; as it came when there are none. */
export function leaveOut(text: string, chosen = "auto", heard?: string | null): string {
  const en = english(text, chosen, heard);
  let at = 0;
  for (;;) {
    SOUND.lastIndex = at;
    const m = SOUND.exec(text);
    if (!m) return text;
    const from = m.index + m[1].length, word = m[2], marks = m[3];
    const before = text.slice(0, from), after = text.slice(from + word.length + marks.length);
    const head = before.trimEnd(), gap = before.slice(head.length);
    const starts = !head || ".!?…:;".includes(head.at(-1)!) || gap.includes("\n");
    if (keep(before, word, marks, after, en) || (starts && marks.includes("?"))) { at = from + word.length; continue; }
    let rest = after.replace(LEAD, "");
    if (starts) {
      // Its own sentence goes with its full stop; the next word takes over its capital.
      const w = PLAIN.exec(rest)?.[0];
      if (isUpper(word[0]) && w && w === w.toLowerCase() && !(chosen === "tr" && rest[0] === "i")) rest = rest[0].toUpperCase() + rest.slice(1);
      text = rest ? before + rest : head;
      at = head.length;
      continue;
    }
    const core = head.replace(SEPS, ""), sep = head.slice(core.length).trim(), stop = marks.replaceAll(",", "");
    const space = after.slice(0, after.length - after.trimStart().length);
    if (stop) text = core + stop + after;
    else if (!rest) text = core;
    else if (space.includes("\n")) text = core + after;
    else if (OPEN.test(core) || !(sep || marks || /^\s*[—–]/.test(after))) text = `${core} ${rest}`;
    else if (sep && !sep.includes(",")) text = head + gap + rest;
    else text = `${core}, ${rest}`;
    at = core.length;
  }
}
