/**
 * What a `mystical://` link may say here, and nothing more.
 *
 * The desktops' own forms (macos DeepLink.swift, windows DeepLink.cs):
 *
 *     mystical://open            the app
 *     mystical://session/<id>    one chat; also mystical://open?s=<id>
 *
 * Neither names the computer the chat is on, so a chat link is a question for the person and never
 * a place to go. Any page or app can make one: what is read is an id or nothing, and the text of the
 * link goes no further than this function. Stricter than a desktop, which decodes escapes, takes
 * the first of two ids and ignores what it doesn't know. No chat's id needs any of that.
 */
export type ChatLink = { kind: "app" } | { kind: "chat"; chatId: string } | { kind: "unreadable" };

/** The longest link read below has 84 characters. */
const LONGEST = 128;
const LINK = /^mystical:\/\/(open|session)?([/?][\w/?=-]*)?$/i;

/** Null: not a `mystical:` link, so not this app's to answer (a development build has links of its own). */
export function readLink(raw: unknown): ChatLink | null {
  if (typeof raw !== "string" || !/^mystical:/i.test(raw)) return null;
  const m = raw.length <= LONGEST ? LINK.exec(raw) : null;
  if (!m) return { kind: "unreadable" };
  const host = m[1]?.toLowerCase(), rest = m[2] ?? "";
  if (rest === "" || rest === "/") return { kind: "app" };
  const chatId = (host === "session" ? /^\/([\w-]{1,64})\/?$/ : host === "open" ? /^\/?\?s=([\w-]{1,64})$/ : null)?.exec(rest)?.[1];
  return chatId ? { kind: "chat", chatId } : { kind: "unreadable" };
}
