/**
 * Whether an editor or a terminal on the desktop was at a chat, by that desktop's own `running` answer (admin).
 *
 * runner._build_status at 89bc66d1 says it under the chat's id, with `source` "native". "working": its program wrote in
 * the last 3 seconds, or its helpers run. "live": the program is open and wrote in the last 90 seconds. So "live" is
 * something recent, and never that somebody is at it now. An entry of the desktop's own turn stands in its place, and a
 * chat gone on with there under another id has none. So no entry says nothing: neither that it is closed nor that it is safe.
 */
import { sayMode } from "./mode.ts";
import type { Snapshot } from "./session.ts";
import { receivedChat, type Chat, type Running } from "../node/index.ts";

export type EditorActivity = "working" | "recent";
/** unread: asked for a message about to leave, and the desktop didn't say, or in words this app doesn't know. */
export type Elsewhere = EditorActivity | "unread";

/** By the chat's id alone. A path, a title and another chat's entry prove nothing. */
export function activityIn(status: Running["status"], chatId: string): Elsewhere | null {
  if (!Object.hasOwn(status, chatId)) return null;
  const s = status[chatId] as { state?: unknown; source?: unknown } | null | undefined;
  if (s?.source === "bridge") return null;
  return s?.source !== "native" ? "unread" : s.state === "working" ? "working" : s.state === "live" ? "recent" : "unread";
}

/** An editor's or a terminal's own chat, or one the desktop went on with, which keeps its id. */
const ITS_OWN = new Set(["vscode", "terminal", "bridge"]);
/** Of the chats in one list, those that were active that way. A copy, a teammate's, one that can't be placed and an id that stands there twice are left out. */
export function editorActivity(status: Running["status"], chats: readonly Chat[]): Map<string, EditorActivity> {
  const out = new Map<string, EditorActivity>(), seen = new Set<string>();
  for (const c of chats) {
    const now = activityIn(status, c.id);
    if (seen.has(c.id)) out.delete(c.id);
    else if (now && now !== "unread" && !c.mirror && ITS_OWN.has(c.origin ?? "") && !receivedChat(c)) out.set(c.id, now);
    seen.add(c.id);
  }
  return out;
}

/** Beside the message. Each says what was seen and when, and none that it is safe. */
export function sayElsewhere(e: Elsewhere, desktop: string): string {
  if (e === "unread") return `${desktop} didn't say whether an editor or a terminal is at work in this chat. A message from here could run beside it.`;
  return `${e === "working" ? `An editor or a terminal on ${desktop} was at work in this chat` : `This chat was active in an editor or a terminal on ${desktop} within the 90 seconds`} before this phone last asked. A message from here could run beside work there, on the same files.`;
}

/** What a person says yes to before a message goes, or null when nothing needs one. A line that came up a moment before a tap may not have been read. */
export function firstReview(now: Pick<Snapshot, "mode" | "elsewhere">, desktop: string): string | null {
  const mode = sayMode(now.mode.id, desktop, now.mode), active = now.elsewhere ? sayElsewhere(now.elsewhere, desktop) : "";
  return mode.tone === "unknown" || (now.mode.editor && active) ? [`${mode.label}. ${mode.text}`, active].filter(Boolean).join("\n\n") : null;
}
