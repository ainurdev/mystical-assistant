/**
 * What a desktop recorded about its own updates (`GET changelog`, bridge/notices.py changelog() at
 * 89bc66d1), cut down to what a phone may show.
 *
 * A row is one update. "updated" was written when Mystical started there and its checkout had moved
 * on (bridge/whatsnew.py). "coming" is what waited upstream when that desktop last looked. Neither
 * says which version runs there now: a later start may have recorded nothing. A change's own note
 * (docs/changes/*.md, REL-15) is one of the lines, with the state it shows in and maybe a picture.
 *
 * Kept: the words as one line of plain text each, the commits from and to, how many, the branch.
 * Dropped here, so no screen has them: the compare address, the pictures' names, the folder of the
 * checkout, the read mark, and every field this doesn't know. The words are a model's, a commit's or
 * a note's, so anything can be in them: an address and what has the form of a key are taken out, and
 * nothing is read as markup.
 */

/** What the desktop sends at most (notices.py changelog, emit), and what is shown of a line. */
export const MOST = { updates: 50, title: 200, body: 600, line: 200, lines: 20 } as const;
/** The desktop signs nothing two minutes off, so a later time than this isn't a time. */
const AHEAD_S = 300;

export interface Change {
  /** The part of Mystical it is about, or "". */
  area: string;
  text: string;
  /** The state it only shows in, from the change's own note. */
  when: string;
  /** Where it is on the desktop: a key of PLACES (words.ts), or null. */
  place: string | null;
  /** The desktop has a picture or a clip of it. */
  picture: boolean;
}
export interface Update {
  id: number;
  /** "recorded": found at a start of that desktop. "waiting": not taken when this was written. */
  kind: "recorded" | "waiting";
  title: string;
  changes: Change[];
  /** Seconds since the epoch. Null: no time that can be one. */
  at: number | null;
  /** Commits, seven characters each. Null: not told. */
  from: string | null;
  to: string | null;
  branch: string | null;
  commits: number | null;
  /** Commits the lines leave out. */
  rest: number;
  /** Who wrote the words. Null: not told. */
  by: "model" | "commits" | null;
  /** Words are missing: the desktop keeps only so many, or this app stopped. */
  cut: boolean;
}
export interface Notes {
  /** Waiting first, then newest first. */
  updates: Update[];
  /** Records that can't be read, or that share a number. */
  skipped: number;
  /** As many as the desktop ever sends: there may be more. */
  full: boolean;
}

type Obj = Record<string, unknown>;
export const isObject = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);

/** Marks that reorder or hide what stands around them. Those that join letters stay: Persian needs them. */
const MARKS = /[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\ufff9-\ufffb]/g;
const BLANK = /[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;
const ADDRESS = /\b[a-z][a-z0-9+.-]{1,20}:\/\/\S+/gi;
/** A key by its form, a value named as one, or a long run no word has. A net under the unexpected, no proof that nothing slips through. */
const KEYS = [
  /-----BEGIN [A-Z ]+-----.*?(?:-----END [A-Z ]+-----|$)/g,
  /\b(?:(?:sk|pk|rk|glpat|xox[a-z]|whsec)[-_]|(?:gh[pousr]|github_pat|npm|hf)_|(?:AKIA|ASIA)[A-Z0-9]|AIza|eyJ)[\w.-]{8,}/g,
  /\bbearer\s+\S{8,}/gi,
  /\b[\w-]*(?:password|passwd|secret|token|api[-_]?key)["']?\s*[=:]\s*\S+/gi,
  /[A-Za-z0-9+_=-]{32,}/g,
];

/** One line of plain text, and whether some of it is missing. */
function line(x: unknown, most: number): { text: string; cut: boolean } {
  if (typeof x !== "string") return { text: "", cut: false };
  // The rest of an oversize text isn't looked at. What is, is cleaned before it is cut, so no key is halved past its form.
  const far = most * 4;
  let s = x.slice(0, far).replace(MARKS, "").replace(BLANK, " ").trim().replace(ADDRESS, "[address left out]");
  for (const k of KEYS) s = s.replace(k, "[left out]");
  if (s.length <= most) return { text: s, cut: x.length > far };
  const head = s.slice(0, most - 1);
  // Never half of a character that takes two places.
  return { text: `${/[\ud800-\udbff]$/.test(head) ? head.slice(0, -1) : head}…`, cut: true };
}

const sha = (x: unknown): string | null => (typeof x === "string" && /^[0-9a-f]{7,64}$/.test(x) ? x.slice(0, 7) : null);
const count = (x: unknown): number | null => (Number.isSafeInteger(x) && (x as number) >= 0 && (x as number) < 1e6 ? (x as number) : null);
const branch = (x: unknown): string | null => (typeof x === "string" && /^[\w][\w./-]{0,59}$/.test(x) && line(x, 60).text === x ? x : null);
const time = (x: unknown, now: number): number | null => (typeof x === "number" && x > 0 && x <= now + AHEAD_S ? x : null);

function readOne(x: unknown, now: number): Update | null {
  if (!isObject(x) || !Number.isSafeInteger(x.id) || (x.id as number) <= 0) return null;
  if ((x.kind !== "updated" && x.kind !== "coming") || typeof x.body !== "string") return null;
  const meta = isObject(x.meta) ? x.meta : {}, title = line(x.title, MOST.title);
  const lines = x.body.slice(0, MOST.body * 4).split("\n").filter((l) => l.trim());
  // One entry for each line. A shorter list can't be laid beside them, so none of it is used.
  const column = (key: string): unknown[] => { const c = meta[key]; return Array.isArray(c) && c.length >= lines.length ? c : []; };
  const go = column("go"), when = column("when"), media = column("media");
  let cut = title.cut || x.body.length >= MOST.body || lines.length > MOST.lines;
  const changes: Change[] = [];
  lines.slice(0, MOST.lines).forEach((l, i) => {
    const said = line(l, MOST.line), state = line(when[i], MOST.line), at = said.text.indexOf(" — ");
    cut ||= said.cut || state.cut;
    if (!said.text) return;
    changes.push({
      area: at > 0 ? said.text.slice(0, at) : "", text: at > 0 ? said.text.slice(at + 3) : said.text, when: state.text,
      place: typeof go[i] === "string" ? (go[i] as string).slice(0, 40) : null,
      picture: isObject(media[i]) && [media[i].still, media[i].clip].some((n) => typeof n === "string" && n !== ""),
    });
  });
  if (!title.text && !changes.length) return null;
  return {
    id: x.id as number, kind: x.kind === "coming" ? "waiting" : "recorded", title: title.text || "Without a title", changes,
    // A waiting one is written again as more comes in, under the time it was first seen.
    at: (x.kind === "coming" ? time(meta.written, now) : null) ?? time(x.at, now),
    from: sha(meta.from), to: sha(meta.to), branch: branch(meta.branch), commits: count(meta.commits), rest: count(meta.rest) ?? 0,
    by: meta.ai === true ? "model" : meta.ai === false ? "commits" : null, cut,
  };
}

/** `now` in seconds. Null: this isn't a changelog's answer. */
export function readNotes(body: unknown, now: number): Notes | null {
  if (!isObject(body) || !Array.isArray(body.notices)) return null;
  const all = body.notices, sent = all.slice(0, MOST.updates).map((x) => readOne(x, now)), times = new Map<number, number>();
  for (const u of sent) if (u) times.set(u.id, (times.get(u.id) ?? 0) + 1);
  const updates = sent.filter((u) => u !== null).filter((u) => times.get(u.id) === 1)
    .sort((a, b) => Number(b.kind === "waiting") - Number(a.kind === "waiting") || b.id - a.id);
  return { updates, skipped: sent.length - updates.length, full: all.length >= MOST.updates };
}
