/**
 * Whether a chat is a Rivendell job's, and what to call it without its prompt.
 *
 * The rows of every list and search are named by it before anything draws them (received.ts, copies.ts), so it stands
 * in this folder: contract/contract.check.ts keeps imports of the others out of it. What a job may do, how it ran and
 * why it failed is shared/rivendellJobs, which reads a job's name here too.
 */
import type { Chat } from "./wire.ts";

export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
export const str = (x: unknown): string | null => (typeof x === "string" && x ? x : null);

/** Somebody else's text as one plain line: no control or direction marks, no address, and an end. */
export function plain(x: unknown, max = 140): string {
  if (typeof x !== "string") return "";
  const s = x.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, (m) => (/[\s\p{Zl}\p{Zp}]/u.test(m) ? " " : "")).replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+|\bwww\.\S+/gi, "[link]").trim(), all = [...s];
  return all.length > max ? `${all.slice(0, max - 1).join("").trimEnd()}…` : s;
}

/** The kinds of job by the dashboard's words (web/src/lib/jobs.ts). What each may do is in shared/rivendellJobs/kinds.ts. */
export const KIND_NAMES = {
  review: "Review",
  impl: "Implement",
  conflict: "Conflicts",
  "design-build": "Design build",
  "code-wiki": "Code wiki",
  todolist: "Todo list",
  taskdesc: "Task description",
  changelog: "Changelog",
  news: "Newspaper",
  deck: "Deck",
  video: "Video",
  "meeting-notes": "Meeting notes",
  "project-summary": "Project summary",
  "meeting-brief": "Meeting brief",
  "spec-draft": "Spec",
  "feedback-triage": "Feedback triage",
  "client-health": "Client health",
  "feedback-translation": "Feedback translation",
  "feedback-retest": "Feedback retest",
  "device-run": "Test on this Mac",
} as const;
export function kindName(kind: string | null, step: string | null = null): string {
  if (kind === "todolist" && step === "recommendations") return "Recommendations";
  return (kind !== null && Object.hasOwn(KIND_NAMES, kind) ? KIND_NAMES[kind as keyof typeof KIND_NAMES] : null) ?? (kind ? "A newer kind of job" : "Rivendell job");
}

/** The job on a chat: an object in the list, the same as JSON text on the chat's own page. */
export function jobIn(chat: Chat): Record<string, unknown> {
  let raw = (chat as Chat & { job?: unknown }).job;
  if (typeof raw === "string") try { raw = JSON.parse(raw); } catch { raw = null; }
  return isObject(raw) ? raw : {};
}
/** The name Rivendell gave it, or a newspaper's day. Never the chat's own title: that can be the prompt's first words. */
export const nameIn = (job: Record<string, unknown>): string => plain(job.title) || (job.kind === "news" && /^\d{4}-\d{2}-\d{2}$/.test(str(job.date) ?? "") ? `Newspaper · ${str(job.date)}` : "");
export const isRivendell = (origin: string): boolean => origin === "rivendell" || origin.startsWith("rivendell:");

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
