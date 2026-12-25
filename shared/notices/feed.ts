/**
 * What a desktop's bell answers (`GET notices`, bridge/notices.py feed() at 89bc66d1), cut down to
 * what this phone may show.
 *
 * The route sends whole rows. A row's `body` can be a command, an agent's last words or an error's
 * text, and its `meta` has links, folders and ids of turns. Nothing asks for less, so they do cross
 * the signed connection. They end here: neither is kept, drawn, spoken or logged. Nor is the title:
 * a chat's is the start of its first prompt until somebody names it (store.py title_source "auto"),
 * a pull request's, a job's and a teammate's are other people's words, and no filter can tell a
 * private sentence from a plain one. What happened is said in this app's own words, from the row's
 * kind (words.ts), and a few facts that can't hold a sentence (Fact).
 *
 * Left out, because they have a place of their own: what waits on you (tier "needs", the Attention
 * tab) and Mystical's own updates (the changelog on the desktop). The rest is grouped as the
 * desktop's bell does it (dashboard lib/notices.ts groupBySubject): the newest of each subject, and
 * how many came before it.
 */
/** How long a desktop keeps a notice (KEEP_S), and how many it sends at most (LIMIT). */
export const KEEP_S = 7 * 86400, LIMIT = 200;
/** The desktop signs nothing two minutes off, so a later time than this isn't a time. */
const AHEAD_S = 300;

export interface Notice {
  /** The desktop's number for it. It means nothing without its desktop. */
  id: number;
  kind: string;
  /** What it is about, as the desktop keys it. To compare, never to show. */
  subject: string;
  fact: Fact;
  /** Seconds since the epoch. Null: the desktop sent no time that can be one. */
  at: number | null;
  /** Null: the desktop didn't say. */
  read: boolean | null;
  /** The one chat it names, there. Null: none, or two different ones. */
  chat: string | null;
  /** Older ones about the same thing. */
  earlier: number;
}
/** "expired": older than its desktop keeps one, so only a copy from before still has it. */
export type State = "new" | "read" | "unknown" | "expired";

export interface Feed {
  rows: Notice[];
  /** Records that can't be read, or that share a number. */
  skipped: number;
  /** The desktop sent as many as it ever does: there may be more. */
  full: boolean;
  /** Each number it sent, and whether it is read there: also of those a newer one stands for. */
  marks: ReadonlyMap<number, boolean | null>;
}

type Obj = Record<string, unknown>;
export const isObject = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const UPDATES = ["updated", "coming"];
const chatId = (x: unknown): string | null => (typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x) ? x : null);

/** What sets one notice apart from another, and can't hold anybody's words: numbers, and words of a closed list. A project is its folder's name. */
export interface Fact { project?: string; pr?: number; took?: number; job?: string; shared?: string }
const JOBS = ["review", "impl", "conflict", "design-build", "code-wiki", "todolist", "taskdesc", "changelog", "news", "deck", "video", "meeting-notes", "project-summary", "meeting-brief", "device-run"];
/** A folder's last name, if it is one: no path, no sentence, nothing with the form of a key. */
function folder(x: unknown): string | null {
  const name = typeof x === "string" ? x.split("/").filter(Boolean).pop() ?? "" : "";
  return /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,39}$/u.test(name) && !/^(?:(?:sk|pk|rk|glpat|xox[a-z])[-_]|(?:gh[pousr]|github_pat|npm|hf)_|(?:AKIA|ASIA)[A-Z0-9]|AIza)/.test(name) && !/[A-Za-z0-9]{24,}/.test(name) ? name : null;
}
function factOf(source: unknown, kind: string, meta: Obj): Fact {
  const f: Fact = {}, project = source === "session" ? folder(meta.project) : null;
  if (project) f.project = project;
  if (kind.startsWith("pr_") && Number.isSafeInteger(meta.number) && (meta.number as number) > 0) f.pr = meta.number as number;
  if (typeof meta.elapsed === "number" && meta.elapsed >= 1 && meta.elapsed < KEEP_S) f.took = Math.round(meta.elapsed);
  if (kind.startsWith("rv_") && JOBS.includes(meta.job_kind as string)) f.job = meta.job_kind as string;
  if (kind === "team_in" && ["session", "picture", "file"].includes(meta.kind as string)) f.shared = meta.kind as string;
  return f;
}

function readOne(x: unknown): (Notice & { aside: boolean }) | null {
  if (!isObject(x) || !Number.isSafeInteger(x.id) || (x.id as number) <= 0 || typeof x.kind !== "string" || !x.kind || typeof x.subject !== "string" || !x.subject) return null;
  const meta = isObject(x.meta) ? x.meta : {}, named = meta.session_id == null || meta.session_id === "" ? null : meta.session_id;
  const own = x.source === "session" ? x.subject : null;
  return {
    id: x.id as number, kind: x.kind, subject: x.subject, fact: factOf(x.source, x.kind, meta),
    at: typeof x.at === "number" && Number.isFinite(x.at) && x.at > 0 ? x.at : null,
    read: typeof x.read === "boolean" ? x.read : null,
    chat: own !== null && named !== null && named !== own ? null : chatId(named ?? own),
    earlier: 0, aside: x.tier === "needs" || x.group === "updates" || UPDATES.includes(x.kind),
  };
}

/** Null: this isn't a bell's answer. */
export function readFeed(body: unknown): Feed | null {
  if (!isObject(body) || !Array.isArray(body.notices)) return null;
  const sent = body.notices.map(readOne), times = new Map<number, number>();
  for (const n of sent) if (n) times.set(n.id, (times.get(n.id) ?? 0) + 1);
  const good = sent.filter((n) => n !== null).filter((n) => times.get(n.id) === 1).sort((a, b) => b.id - a.id);
  const by = new Map<string, Notice>();
  for (const { aside, ...n } of good) {
    if (aside) continue;
    const newest = by.get(n.subject);
    if (newest) newest.earlier++; else by.set(n.subject, n);
  }
  return { rows: [...by.values()], skipped: sent.length - good.length, full: sent.length >= LIMIT, marks: new Map(good.map((n) => [n.id, n.read])) };
}

/** `now` in seconds. Without a time nobody can say that a notice still counts. */
export function stateOf(n: Pick<Notice, "at" | "read">, now: number): State {
  if (n.at === null || n.at > now + AHEAD_S) return "unknown";
  if (n.at < now - KEEP_S) return "expired";
  return n.read === null ? "unknown" : n.read ? "read" : "new";
}
