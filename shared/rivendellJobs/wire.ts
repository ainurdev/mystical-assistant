/**
 * What a desktop says about its Rivendell jobs, read from bridge/rivendell.py, rivendell_jobs.py
 * and dashboard/server.py at 89bc66d1. contract/rivendellJobs/answers.json holds real answers.
 *
 * Two routes tell it. `rivendell/queue` (admin) has what waits and what runs, for as long as it
 * does. A job's chat (`sessions`, work) keeps what became of it. `running` (admin) says which
 * chats wait for a person. All three are answered by the desktop itself: none asks Rivendell.
 *
 * `GET rivendell` is left alone on purpose. It would say whether a connection is up, but the same
 * answer carries addresses, folders and the end of each token.
 *
 * Links, repository batches and the text of a failure stop here: a row that leaves this file
 * holds names, numbers and words of ours. So does a chat's title: the desktop makes one from the
 * prompt when Rivendell sent no name, and a prompt can hold a client's words. The job's own name
 * is used, or none.
 */
import type { Chat } from "../node/index.ts";
import { kindName } from "./kinds.ts";

export const QUEUE_ROUTE = { method: "GET", path: "rivendell/queue", level: "admin" } as const;

/** A row of the queue, as far as this app keeps it. */
export interface QueueRow {
  connection: { id: string; name: string };
  /** "<kind>:<request>". One request id can sit in two connections. */
  key: string;
  kind: string;
  request: string;
  about: string;
  step: string | null;
  at: number;
  status: "held" | "running";
  /** A teammate's, open to every bridge. Null: a waiting row that didn't say. */
  offered: boolean | null;
  chatId: string | null;
}

/** A job as its chat keeps it. */
export interface Filed {
  chatId: string;
  /** The name Rivendell gave it: of a pull request, task, project, file or meeting. Empty: none on record. */
  name: string;
  origin: string;
  created: number;
  updated: number;
  kind: string | null;
  connection: { id: string | null; name: string };
  request: string | null;
  step: string | null;
  repo: string | null;
  number: number | null;
  outcome: string | null;
  /** Why it failed: only what `why` below knows. */
  why: Why | null;
  endedAt: number | null;
  /** Its prompt held somebody else's words, so it ran with no tools, or locked. */
  outside: boolean;
}

export type Why =
  | { of: "person"; rounds: number }
  | { of: "checkout" | "busy" | "time" | "silent" | "unanswered" | "empty" | "refused" | "done" | "gone" | "declined" | "bridge" | "other" };

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown): string | null => (typeof x === "string" && x ? x : null);
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const isId = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x);

/** Somebody else's text as one plain line: no control or direction marks, no address, and an end. */
export function plain(x: unknown, max = 140): string {
  if (typeof x !== "string") return "";
  const s = x.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, (m) => (/[\s\p{Zl}\p{Zp}]/u.test(m) ? " " : "")).replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+|\bwww\.\S+/gi, "[link]").trim(), all = [...s];
  return all.length > max ? `${all.slice(0, max - 1).join("").trimEnd()}…` : s;
}

/** The desktop's own sentences for a failure, by their openings. Agents and tools write the rest, so none of it is passed on. */
const WHYS: readonly [RegExp, Exclude<Why["of"], "person" | "other">][] = [
  [/^no local checkout for /, "checkout"], [/^could not start a Claude run/, "busy"], [/^run timed out after /, "time"], [/^run killed after /, "silent"],
  [/^nobody answered in /, "unanswered"], [/^run finished without producing /, "empty"], [/^Rivendell could not use the result\./, "refused"],
  [/^Stopped: the task is done\./, "done"], [/^Stopped: the task left the board\./, "gone"], [/^declined by operator/, "declined"], [/^bridge error: /, "bridge"],
];
/** `needsPerson` itself goes to Rivendell and isn't kept. The sentence is (bridge/rivendell_fixes.py needs_person). */
export function whyOf(kind: string | null, error: unknown): Why {
  const s = typeof error === "string" ? error : "", rounds = /^Needs you: the checks of \S+ still fail after (\d+) fix rounds?\./.exec(s)?.[1];
  if (kind === "impl" && rounds) return { of: "person", rounds: Number(rounds) };
  return { of: WHYS.find(([rx]) => rx.test(s))?.[1] ?? "other" };
}

/** A row, or null for one that can't be read. A caller counts those: a job nobody mentions looks like no job. */
export function readRow(x: unknown): QueueRow | null {
  if (!isObject(x)) return null;
  const id = str(x.instance_id), kind = str(x.kind), request = str(x.request_id), at = num(x.created_at), status = x.status;
  if (!id || !kind || !request || at === null || (status !== "held" && status !== "running") || x.key !== `${kind}:${request}`) return null;
  if (status === "running" && !isId(x.session_id)) return null;
  return {
    connection: { id, name: plain(x.instance, 60) || id }, key: `${kind}:${request}`, kind, request, at, status,
    about: plain(x.label) || plain(x.slug), step: str(x.step), offered: typeof x.offered === "boolean" ? x.offered : null, chatId: isId(x.session_id) ? x.session_id : null,
  };
}

/** The job on a chat: an object in the list, the same as JSON text on the chat's own page. */
function jobIn(chat: Chat): Record<string, unknown> {
  let raw = (chat as Chat & { job?: unknown }).job;
  if (typeof raw === "string") try { raw = JSON.parse(raw); } catch { raw = null; }
  return isObject(raw) ? raw : {};
}
/** The name Rivendell gave it, or a newspaper's day. Never the chat's own title: that can be the prompt's first words. */
const nameIn = (job: Record<string, unknown>): string => plain(job.title) || (job.kind === "news" && /^\d{4}-\d{2}-\d{2}$/.test(str(job.date) ?? "") ? `Newspaper · ${str(job.date)}` : "");
const isRivendell = (origin: string): boolean => origin === "rivendell" || origin.startsWith("rivendell:");

/**
 * What gives away an address that has no scheme, so `plain` leaves it: a name with a dot before a path, query or
 * fragment, a machine's own address, a `key=value` query, a git remote, or the escapes of one. "next.js#12", "app.ts:42",
 * "and/or" and "v1.2/v1.3" stay names. A lone "sample.example" does too: nothing tells it from "README.md".
 */
const BARE_LINK = new RegExp([
  String.raw`[\p{L}\p{N}_-][.。](?:\p{L}{2,}|xn--[a-z0-9-]+)\.?(?::\d+)?(?:[/\\]|\?\S|#(?!\d+(?:[\s),.:\]]|$))\S)`,
  String.raw`(?:\blocalhost|\b\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f]*:[0-9a-f:.]+\])(?::\d|[/\\?#])`,
  String.raw`[?&][^\s=&?]+=`, String.raw`:[/\\]{2}`, String.raw`\S@[^\s:@]+:\S`, String.raw`%(?:2f|3a|3d|3f)`,
].join("|"), "iu");
/** The whole name is looked at, before its end is cut off, and in the letters that wide or styled ones stand for. */
const holdsLink = (name: unknown): boolean => BARE_LINK.test(plain(name, Infinity).normalize("NFKC"));

/** The dashboard's group for them (web/src/lib/jobs.ts JOBS_NAME). */
const JOBS_GROUP = "Rivendell jobs";
/** Folders only Rivendell's runs make: the desktop counts a chat there as a job also when nothing else says so. */
const JOB_FOLDER = /^\/\.bridge_uploads\/(meetings|videos|video-[^/]+)(\/|$)/;
/**
 * For the list of chats: what to call a job's chat there, or null for any other chat. It is the dashboard's own rule
 * (jobs.ts isJob): a copy of another machine's chat counts by the origin it has there. Only a name and that it is one
 * come out, and a name that may hold an address gives way to the kind of job. It is no link to a job, and says nothing
 * about how that ran or what it may do. The caller has already left out a teammate's chat, which that desktop keeps
 * apart whatever else its row says.
 */
export function jobChat(chat: Chat): { plugin: string; title: string } | null {
  const job = jobIn(chat), kind = str(job.kind);
  return isRivendell(chat.mirror?.origin ?? chat.origin ?? "") || JOB_FOLDER.test(chat.project) || kind ? { plugin: JOBS_GROUP, title: (!holdsLink(job.title) && nameIn(job)) || kindName(kind, str(job.step)) } : null;
}

/** A job's chat, null for any other chat, "elsewhere" for a third machine's that is only copied here. */
export function readFiled(chat: Chat): Filed | "elsewhere" | null {
  const job = jobIn(chat), origin = chat.origin ?? "", there = chat.mirror?.origin ?? "", kind = str(job.kind);
  if (!isRivendell(origin) && !isRivendell(there) && !kind) return null;
  if (chat.mirror || origin.startsWith("mirror:")) return "elsewhere";
  // A spec's own review runs in a chat of its own, and has only the mark for outside words.
  const outcome = str(job.outcome), id = str(job.instance);
  return {
    chatId: chat.id, name: nameIn(job), origin, created: num(chat.created) ?? chat.updated, updated: chat.updated,
    kind, connection: { id, name: plain(origin.replace(/^rivendell:?/, ""), 60) || id || "Rivendell" }, request: str(job.request), step: str(job.step), repo: plain(job.repo, 100) || null, number: num(job.number),
    outcome, why: outcome === "failed" ? whyOf(kind, job.error) : null, endedAt: outcome ? num(job.at) : null, outside: job.untrusted === true,
  };
}
