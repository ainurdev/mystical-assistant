/**
 * What the app's ordinary ways to a chat need to know: the list, search, a found message, the queue,
 * and opening. Pure: the common guard (shared/node readOnly, shared/sessions) belongs to the app and
 * asks here.
 *
 * Two kinds of chat must not be mixed up:
 * - A chat that hosted a teammate's run has the origin "device-run:<connection id>", on the desktop
 *   that ran it. A copy of it on another desktop has "mirror:<node id>" and the first one as
 *   `mirror.origin`. No device may write in either: that desktop refuses every turn
 *   (bridge/team.py refusal), whatever the phone's access.
 * - A chat that asked for a run is somebody's ordinary chat, of any origin. It is never "hosted",
 *   and stays as writable as it was. Only the report in it is kept off the phone (sent.ts).
 */
import type { SearchHit } from "../node/index.ts";
import { isHostedRun, readHosted, type HostedRun } from "./hosted.ts";
import { readReturned } from "./sent.ts";
import { returnedText } from "./said.ts";
import { fields, str } from "./text.ts";
import { hostedTitle } from "./words.ts";

export interface HostedEntry {
  run: HostedRun;
  /** In place of the row's title, which is the asker's words. */
  title: string;
}
/**
 * For a row of `GET sessions`: null when it is any other chat. When it isn't null, show `title`, open
 * `HostedRun` in place of the chat, and ask for none of `sessions/<id>`, `run`, `queue`, a draft or an upload.
 */
export function hostedEntry(nodeId: string, row: unknown): HostedEntry | null {
  const run = readHosted(nodeId, row);
  return run && { run, title: hostedTitle(run) };
}

/**
 * A chat origin this desktop version writes, other than a run's (89bc66d1). One that isn't here is a newer
 * desktop's, and what such a chat holds isn't known.
 */
const ORDINARY = /^(?:dashboard|telegram|bot|miniapp|browser|vscode|terminal|automation|butler|helper|work|ticket|ticket-merge|preview-queue|rivendell|(?:rivendell|node|team|api):.+)$/;
export type ChatKind = "hosted" | "ordinary" | "unknown";
/** From the row alone. "unknown": no row, no origin, an unfamiliar one, a copy that doesn't say what of, or a run's details under another origin. */
export function chatKind(row: unknown): ChatKind {
  if (isHostedRun(row)) return "hosted";
  const r = fields(row), origin = str(r.origin), copy = !!r.mirror || origin.startsWith("mirror:");
  return !r.device && ORDINARY.test(copy ? str(fields(r.mirror).origin) : origin) ? "ordinary" : "unknown";
}

/** The rows the app has from one desktop: its chat list, and its history when that was read. Null: none. */
export type Lists = (nodeId: string) => readonly unknown[] | null | undefined;
export type ChatAt = { k: "hosted"; run: HostedRun; title: string } | { k: "ordinary" } | { k: "unknown"; title: string };
export const UNKNOWN_TITLE = "A chat this phone can't place";
/**
 * What a chat is, before anything of it is drawn or read: for every way in that has only ids (a hit, a
 * link, a pin, a restored screen). Only "ordinary" may be opened. "hosted" opens `HostedRun`. "unknown"
 * opens nothing: reading `sessions/<id>` to find out would already fetch what it might hold.
 *
 * The age of the list doesn't matter here, since a chat keeps its origin. It is no leave to act either:
 * "ordinary" says nothing about this phone's rights, which the desktop must have told it now.
 */
export function chatAt(nodeId: string, chatId: string, lists: Lists): ChatAt {
  const mine = (lists(nodeId) ?? []).filter((r) => fields(r).id === chatId), kinds = mine.map(chatKind);
  const run = readHosted(nodeId, mine[kinds.indexOf("hosted")]);
  if (run) return { k: "hosted", run, title: hostedTitle(run) };
  return mine.length && kinds.every((k) => k === "ordinary") ? { k: "ordinary" } : { k: "unknown", title: UNKNOWN_TITLE };
}

export const REPORT_SNIPPET = "Words from a device run's report. They aren't shown on the phone.";
export const CUT_SNIPPET = "Found inside a message this phone hasn't read. It could be a device run's report, so its words aren't shown.";
export const UNKNOWN_SNIPPET = "The desktop's list doesn't have this chat, or doesn't say what it is. Look for it on the desktop.";
/** `withheld`: title or words were replaced, so don't mark the search in them. `opens`: false for a chat that can't be placed. */
export type SafeHit = SearchHit & { withheld: boolean; opens: boolean };
const HEAD = "The device run you sent finished";
/**
 * One search hit, made fit to draw, read out, copy and keep. Null: leave it out, it is a teammate's run.
 *
 * `from`: the message the hit is in, when the app has it loaded: its turn, or its steer. Without it, a
 * message somebody sent is shown only if the snippet starts where the message does, since a report
 * starts with the bridge's own line. The desktop marks a cut start with "…" (bridge/chat_search.py).
 * What the agent said (`text`, `result`) is the chat's own.
 */
export function safeHit(hit: SearchHit, lists: Lists, from?: { sent_by?: string | null }): SafeHit | null {
  const at = chatAt(hit.nodeId, hit.chatId, lists);
  if (at.k === "hosted") return null;
  // Named one by one: a field a newer desktop adds stays out.
  if (at.k === "unknown") return { nodeId: hit.nodeId, chatId: hit.chatId, project: null, title: at.title, snippet: UNKNOWN_SNIPPET, at: hit.at, kind: null, message: null, withheld: true, opens: false };
  const { nodeId, chatId, project, title, message } = hit, said = hit.kind === "text" || hit.kind === "result";
  const held = (snippet: string): SafeHit => ({ nodeId, chatId, project, title, snippet, at: hit.at, kind: null, message, withheld: true, opens: true });
  if (from && from.sent_by !== undefined) return from.sent_by === "mystical:device" ? held(REPORT_SNIPPET) : { ...hit, withheld: false, opens: true };
  if (hit.snippet.includes(HEAD)) return held(REPORT_SNIPPET);
  return !said && /^\s*(?:…|\.\.\.)/.test(hit.snippet) ? held(CUT_SNIPPET) : { ...hit, withheld: false, opens: true };
}

/** A found message's prompt, and who it is from: the desktop's search calls every prompt "yours". */
export const safePrompt = (turn: { prompt: string; sent_by?: string | null }): { text: string; byMystical: boolean } =>
  turn.sent_by === "mystical:device" ? { text: returnedText(readReturned(turn.prompt)), byMystical: true } : { text: turn.prompt, byMystical: false };
