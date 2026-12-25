/**
 * What the chat has on record of one report or one plan.
 *
 * Read off the desktop at 89bc66d1 (gateway_tools._report, runner._handle_control_request):
 *  - A report's `path` counts from the project's main checkout, also when the chat works in a worktree.
 *    One in a worktree elsewhere starts with "../", and the desktop then never hands it out.
 *  - `snapshot` is the text as it was. It is there only for a Butler's task and a chat another device
 *    made, this phone's own included, and only up to 256 KB. `bytes` is the file's size at that moment.
 *  - Moving a chat to another folder rewrites the old path in its events, the snapshot too, so a copy
 *    of another size isn't proof that a part is missing.
 *  - Nothing in the event says which project or folder it was shown in. A chat that was moved before the
 *    phone opened it looks like one that never was, so a path is never proof of whose file it names.
 *  - A plan is what the agent asked approval for, and the desktop keeps 8,000 characters of it.
 */
import { line, reaches, sizeAgainst, tidy } from "./text.ts";

export interface Place { nodeId: string; chatId: string }

/** An EventRow of shared/eventRows (#89), as far as it is used. `event` is the object that came. */
export interface RowLike { key: string; turn: string; kind: string; event?: object }

export interface Kept {
  text: string;
  /** less: smaller than the report was. limit: it ends where the desktop stops keeping, so it may go on. */
  is: "whole" | "less" | "limit";
  bytes: number;
}
export type NoFile =
  | "unread"         // the desktop hasn't said yet what this phone may do
  | "level" | "other_machine"
  | "checkout"       // the chat isn't in its project's own folder, so its file isn't the one a read would give
  | "plan"           // a plan has no file
  | "no_path" | "outside" | "kind"
  | "mismatch";      // the event says it is another turn's
/** `seq`: its place in the chat, null for one that only came live so far. `seal`: all that it said. */
export interface EventMark { turn: string; seq: number | null; seal: string }
export const sealOf = (e: Record<string, unknown>): string => JSON.stringify(["type", "path", "title", "summary", "bytes", "snapshot"].map((k) => e[k] ?? null));
export interface Shown {
  kind: "report" | "plan";
  /** The row's own key: `<turn>:<place in the turn>`. */
  key: string;
  title: string;
  /** The last part of its path. */
  file: string;
  summary: string;
  /** Its size when it was shown. */
  bytes: number | null;
  kept: Kept | null;
  /** Relative to the main checkout, exactly as recorded and fit to be named on screen. Null when `noFile` says why. */
  path: string | null;
  /** What finds this very event again on the desktop. Null when there is no file to ask for. */
  mark: EventMark | null;
  noFile: NoFile | null;
}

export const PLAN_MOST = 8000;

/** Why the desktop couldn't hand out this path, or would read another one. */
function badPath(path: unknown): NoFile | null {
  if (typeof path !== "string" || !path || path.length > 2000) return "no_path";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(path)) return "no_path";
  try { encodeURIComponent(path); } catch { return "no_path"; }       // half a character
  if (path.startsWith("/") || path.split("/").includes("..")) return "outside";
  // A person agrees to a path they read. One that can't be shown as it is can't be agreed to.
  if (path.split("/").some((x) => !x || x === ".") || line(path, 2000) !== path) return "no_path";
  return /\.(md|markdown|txt)$/.test(path) ? null : "kind";
}

export const hasDetail = (row: RowLike): boolean => {
  const e = row.event as { detail?: unknown } | undefined;
  return !!e && (row.kind === "report" || (row.kind === "proposal" && typeof e.detail === "string" && !!e.detail.trim()));
};

/** Null for a row that is neither, or came without its event. */
export function shownOf(row: RowLike): Shown | null {
  if (!hasDetail(row)) return null;
  const e = row.event as Record<string, unknown>;
  if (row.kind === "proposal") {
    const raw = e.detail as string, { text, cut } = tidy(raw);
    return { kind: "plan", key: row.key, title: "Plan", file: "", summary: "", bytes: null, path: null, mark: null, noFile: "plan",
      kept: { text, is: cut || reaches(raw, PLAN_MOST) ? "limit" : "whole", bytes: 0 } };
  }
  const bytes = typeof e.bytes === "number" && Number.isSafeInteger(e.bytes) && e.bytes >= 0 ? e.bytes : null;
  let kept: Kept | null = null;
  if (typeof e.snapshot === "string") {
    const size = sizeAgainst(e.snapshot, bytes), { text, cut } = tidy(e.snapshot);
    kept = { text, is: cut ? "limit" : size.is === "less" ? "less" : "whole", bytes: size.bytes };
  }
  // A stored event names its turn. When that isn't the row's, nobody knows whose path this is.
  const noFile = typeof e.turn_id === "string" && e.turn_id !== row.turn ? "mismatch" : badPath(e.path);
  return {
    kind: "report", key: row.key, title: line(e.title, 160) || "Report", summary: line(e.summary, 600), bytes, kept,
    file: typeof e.path === "string" ? line(e.path.split(/[\\/]/).filter(Boolean).at(-1), 80) : "",
    path: noFile ? null : (e.path as string), noFile,
    mark: noFile ? null : { turn: row.turn, seq: typeof e.seq === "number" && Number.isSafeInteger(e.seq) ? e.seq : null, seal: sealOf(e) },
  };
}
/** Whether today's file may be offered: the copy, where there is a whole one, is the report. */
export const lacks = (s: Shown): boolean => s.kind === "report" && (!s.kept || s.kept.is !== "whole");
