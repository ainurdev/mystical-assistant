/**
 * Where a plain message to an existing chat runs, by the desktop's own word, and a message held to exactly that.
 *
 * `GET send-target?session_id=` says where, with a `target` to send back as it came. `POST send` with it runs the message
 * there, once, or refuses: the desktop compares again up to the moment the turn's child starts, and so does the machine
 * that really runs it (bridge/run_target.py at 5d0e1c4c, a candidate that no desktop has yet). Only an answer from `send-target` for that very chat
 * says that it can: `run_target` among a desktop's features is about that machine alone. An older one has neither route.
 * Nothing here ever tries `run` instead.
 *
 * `target` is that desktop's own and is never made, read or changed here. `where` is for a person to look at.
 */
import type { Problem } from "./client.ts";

/** Opaque. */
export type SendTarget = Readonly<Record<string, unknown>>;
export interface SendWhere {
  /** The machine that runs it. `here`: the paired desktop itself. */
  machine: { id: string; name: string; here: boolean };
  /** Without a leading "/", and with no `folder`: a folder outside the projects one, by its last name alone. */
  project: string;
  /** Null: not told to this phone, or to the desktop it asks, by its access there. The target holds to it all the same. Never filled in from anything else. */
  folder: string | null;
  /** A commit when it is on none, "" outside Git. */
  branch: string;
  butler: boolean;
}
export interface Destination { target: SendTarget; where: SendWhere; /** It was in a turn when asked. */ busy: boolean }

/** Why nothing was started: the desktop's words for it, and those of this phone's own folder check (shared/projects/pins.ts). */
const UNSENT = ["target_changed", "busy", "gone", "outside", "unverified", "denied", "no_chat", "copy", "read_only", "one_hop", "unpaired", "no_session_there",
  "bad_target", "not_plain", "stopped", "not_started", "unsupported", "unreachable", "not_butler", "settings_changed", "moved", "branch"] as const;
/** "outdated" is this phone's word for a paired desktop without the routes. "unsupported" comes from it, about the machine behind it. */
export type UnsentWhy = (typeof UNSENT)[number] | "outdated";

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === "string" && x !== "";

/** Null for anything that doesn't say all of it: then nobody knows where a message would go. */
export function readDestination(b: unknown): Destination | null {
  if (!isObject(b) || !isObject(b.target) || !isObject(b.where) || !isObject(b.where.machine) || typeof b.busy !== "boolean") return null;
  const { target, where } = b, m = b.where.machine;
  if (target.v !== 1 || !isText(target.stamp) || !isText(m.id) || !isText(m.name) || typeof m.here !== "boolean") return null;
  if (!isText(where.project) || (where.folder === null ? where.project.startsWith("~") : !isText(where.folder)) || typeof where.branch !== "string" || typeof where.butler !== "boolean") return null;
  if (m.here ? "there" in target : !isText(target.there)) return null;
  return { target, where: { machine: { id: m.id, name: m.name, here: m.here }, project: where.project, folder: where.folder as string | null, branch: where.branch, butler: where.butler }, busy: b.busy };
}

export type HeldAnswer = { job_id: string; session_id: string; started: boolean } | { suggest_new: true; reason: string; suggested_title: string };
/** A turn's id, or a held prompt with none: with both, or neither, nobody can say what became of the message. */
export const isHeldAnswer = (chatId: string) => (b: Record<string, unknown>): boolean =>
  b.suggest_new === true ? !("job_id" in b) : isText(b.job_id) && b.session_id === chatId && typeof b.started === "boolean";

/** A refusal of either route. Only a `why` that is known says that nothing was started where the status alone doesn't. */
/** `listed`: that desktop names the feature, so a bare 403 or 404 is about this phone or the chat, not about its age. */
export function heldRefusal(got: { problem: Problem; status?: number; body?: unknown }, listed = false): { problem: Problem; why?: UnsentWhy } {
  const { problem, status, body } = got;
  if (status === undefined || status === 200 || status === 401) return { problem };
  const said = isObject(body) ? body.why : undefined, why = UNSENT.find((w) => w === said);
  if (why) return { why, problem: status >= 500 ? { kind: "conflict", message: problem.message } : problem };
  if (said !== undefined) return { problem: status >= 500 || said === "uncertain" ? { kind: "uncertain", message: problem.message } : problem };
  // Neither route is there: an older Mystical.
  return !listed && (status === 403 || status === 404) ? { why: "outdated", problem: { kind: "conflict", message: problem.message } } : { problem };
}
