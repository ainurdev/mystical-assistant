/**
 * Which project's lessons a chat has, over the same `NodeLink` as shared/node. Three GETs, and not one of them names a lesson,
 * a file or a folder: shelf.ts says why the lessons themselves stay on the desktop.
 *
 * The desktop hides its Learn tab while LESSONS is off, and gives lessons to `admin` alone. So this says where they are only
 * when the switch is on and this phone has that access. A chat's project comes from its brief, which holds nothing
 * that was said in it.
 *
 * `may` is asked right before each request, and a no sends nothing. A desktop's own words about a failure stop here.
 */
import { problemOf, type NodeLink, type RefusalWhy } from "../node/index.ts";
import { isObject, isProject, line } from "./wire.ts";

export type LessonsProblem =
  | { kind: "refused"; why: RefusalWhy }
  | { kind:
    | "unreachable" | "wrong_machine" | "not_paired" | "address"
    /** Less than admin there. */
    | "access"
    /** An error there, or an answer this app can't read. */
    | "desktop"
    /** LESSONS is off there, and so is its own Learn tab. */
    | "off"
    /** That desktop has no lessons. */
    | "old"
    /** Stopped on this phone. */
    | "left" };
export type LessonsResult<T> = { ok: true; value: T } | { ok: false; problem: LessonsProblem };
type Kind = Exclude<LessonsProblem["kind"], "refused">;
const no = (kind: Kind): { ok: false; problem: LessonsProblem } => ({ ok: false, problem: { kind } });

/** Whose lessons a chat has, as it was at one moment. */
export interface Place {
  nodeId: string; desktop: string;
  /** The project of the chat, or null, and then `why`. */
  project: string | null;
  /** elsewhere: the chat runs on a machine behind this desktop. theirs: it is a teammate's. unclear: nothing says which. */
  why: "elsewhere" | "theirs" | "unclear" | null;
  /** The chat works in a worktree. Its lessons are written there, and the Learn tab doesn't have them. */
  apart: boolean;
}

export async function findPlace(link: NodeLink, nodeId: string, chatId: string, may: () => boolean): Promise<LessonsResult<Place>> {
  /** `null` from `take`: it can't be read. A 404 is what `missing` makes of it. */
  async function ask<T>(path: string, take: (b: Record<string, unknown>) => T | null, missing: () => LessonsResult<T>): Promise<LessonsResult<T>> {
    if (!may()) return no("left");
    let got;
    try {
      got = await link.request({ nodeId, method: "GET", path });
    } catch (e) {
      const { kind } = problemOf(e, false);
      return no(kind === "wrong_machine" || kind === "not_paired" || kind === "address" ? kind : "unreachable");
    }
    const { status, body } = got;
    if (status === 401) return { ok: false, problem: { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => isObject(body) && body.why === w) ?? "signature" } };
    if (status === 404) return missing();
    if (status !== 200) return no(status === 403 ? "access" : "desktop");
    const value = isObject(body) ? take(body) : null;
    return value === null ? no("desktop") : { ok: true, value };
  }
  const none = { ok: true as const, value: {} as Record<string, unknown> };
  const [info, on, chat] = await Promise.all([
    ask("/node/info", (b) => (typeof b.id === "string" && typeof b.level === "string" ? { id: b.id, level: b.level, name: line(b.name, 80) } : null), () => no("desktop")),
    ask("/node/api/aifeatures", ({ features: f }) => {
      if (!Array.isArray(f)) return null;
      const learn: unknown = f.find((x) => isObject(x) && x.key === "learn");
      return learn === undefined ? "none" : isObject(learn) && typeof learn.enabled === "boolean" ? (learn.enabled ? "on" : "off") : null;
    }, () => no("old")),
    // A chat that isn't there has no project, and that is no failure.
    /^[A-Za-z0-9_-]{1,64}$/.test(chatId) ? ask(`/node/api/session/brief?session=${chatId}`, (b) => (isObject(b.session) && b.session.id === chatId ? b.session : null), () => none) : none,
  ]);
  if (!info.ok) return info;
  if (info.value.id !== nodeId) return no("wrong_machine");
  if (info.value.level !== "admin") return no("access");
  if (!on.ok) return on;
  if (on.value !== "on") return no(on.value === "off" ? "off" : "old");
  if (!chat.ok) return chat;
  const s = chat.value, origin = typeof s.origin === "string" ? s.origin : "";
  const why = /^(team|device-run)(:|$)/.test(origin) ? "theirs" as const : origin.startsWith("mirror:") || s.node ? "elsewhere" as const : isProject(s.project) ? null : "unclear" as const;
  return { ok: true, value: { nodeId, desktop: info.value.name || "that desktop", project: why ? null : s.project as string, why, apart: !why && !!s.worktree && !s.work_cwd } };
}
