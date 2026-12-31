/* What a voice can answer on a card, decided by comparing words, never by a model.

   A permission takes a whole utterance from two short lists and nothing else: a phrase with a word
   more, a "not" anywhere or two answers in it is no answer. Only "allow once" and "deny" exist
   here; a lasting Allow stays a click. English only: a phrase in another language is no answer.

   A question takes one of its options when the words name that one and nothing more. Anything else
   goes in the free text for you to read, and words that name several options pick none. */

// Claude letters its own labels ("A · TOKEN"); that letter wins over the position.
const KEY = /^([A-D]|[1-4])\s*[·.):—–-]\s*/;
const REC = /\s*\(Recommended\)\s*$/i;

/** An option's key, the name to print beside it, and whether Claude recommends
 *  it. Display only: the answer still sends the label exactly as asked. */
export function optionKey(label: string, i: number): { key: string; name: string; rec: boolean } {
  const m = KEY.exec(label);
  const name = label.slice(m ? m[0].length : 0).replace(REC, "").trim();
  return { key: m ? m[1]! : "ABCD"[i] ?? String(i + 1), name: name || label, rec: REC.test(label) };
}

const ALLOW = new Set(["allow", "allow it", "allow this", "allow once", "allow it once", "allow this once", "yes allow", "yes allow it", "yes allow this", "yes allow once"]);
const DENY = new Set(["deny", "deny it", "deny this", "no deny", "no deny it", "do not allow", "do not allow it", "do not allow this", "don't allow", "don't allow it", "don't allow this"]);

/** Case, the comma after a yes or no, and a closing full stop aside. Anything else that isn't a word stays, so it can't match. */
const plain = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[’‘]/g, "'").trim().replace(/^(yes|no),/, "$1 ").replace(/[.!]$/, "").replace(/\s+/g, " ").trim();

export function permissionAnswer(heard: string): "allow" | "deny" | null {
  const t = plain(heard);
  return ALLOW.has(t) ? "allow" : DENY.has(t) ? "deny" : null;
}

type Q = { header: string; question: string; options: { label: string }[]; multiSelect?: boolean; computer?: unknown };

/** A question whose answer gives permission: the switch for questions must not reach it. "Don't" counts
 *  with any apostrophe or none: a model writes ’ as often as '. */
export const asksPermission = (q: Q): boolean =>
  !!q.computer || /\b(permission|permissions|access|approval|approve)\b/i.test(q.header)
  || q.options.some((o) => /^\W*((yes|no|ok|okay|please|i|always|never|ever|not|don\W?t|do)\W+)*(allow|approve|deny|grant|permit|authori[sz]e|reject|decline|disallow)\b/i.test(optionKey(o.label, 0).name));

const ORDER = ["first", "second", "third", "fourth", "fifth", "sixth"], COUNT = ["one", "two", "three", "four", "five", "six"];
const FILLER = new Set(("a an the i i'd i'll i'm we we'd let's let us want would like love prefer go going with for pick picking choose choosing take taking select use option options answer number "
  + "please yes yeah ok okay um uh so well just it is it's that that's one and both my choice think").split(" "));
const words = (s: string) => plain(s).replace(/[^\p{L}\p{N}'+#]+/gu, " ").trim();

export type Heard = { pick: string[] } | { text: string } | { unclear: string };

export function questionAnswer(heard: string, q: Q): Heard {
  const t = words(heard);
  if (!t) return { unclear: "Nothing was heard, so nothing was picked." };
  const opts = q.options.map((o, i) => ({ label: o.label, ...optionKey(o.label, i) })).map((o) => ({ ...o, say: words(o.name) }));
  // The whole of it is one option's name, letter or place.
  const bare = t.replace(/^(?:the |option |number |answer |the option )+/, "").replace(/ (?:one|option|answer)$/, "");
  const whole = opts.filter((o, i) => o.say && (o.say === t || o.say === bare) || o.key.toLowerCase() === bare || bare === ORDER[i] || bare === String(i + 1)
    || (bare === COUNT[i] && t !== COUNT[i]));
  if (whole.length === 1) return { pick: [whole[0]!.label] };
  // Options named somewhere in it, the longest name first, so "dark blue" isn't also "blue".
  let rest = ` ${t} `;
  const named: string[] = [];
  for (const o of [...opts].sort((a, b) => b.say.length - a.say.length)) {
    if (!o.say || !rest.includes(` ${o.say} `)) continue;
    named.push(o.label);
    rest = rest.split(` ${o.say} `).join("  ");
  }
  const said = rest.split(" ").filter((w) => w && !FILLER.has(w));
  // Two options of the same name, or a name with more said around it: your own words, for you to read.
  if (!named.length || said.length || whole.length > 1) return { text: heard.trim() };
  if (named.length > 1 && !q.multiSelect) return { unclear: "That names more than one option, so nothing was picked." };
  return { pick: opts.filter((o) => named.includes(o.label)).map((o) => o.label) };
}
