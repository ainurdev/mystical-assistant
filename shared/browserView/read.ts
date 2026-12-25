/**
 * What a desktop says about a chat's shared browser, read field by field.
 *
 * From bridge/design_browser.py `View.state` at 89bc66d1, over `POST chat/design-browser {op: "state"}`.
 * One Chromium per project, whose sign-ins all its chats share, and one view per chat with its own tabs.
 * The answer names neither the chat nor the project, so whoever asks has to remember for what.
 *
 * Titles and addresses are written by web pages: they are data, drawn as text, and never opened.
 * An address can carry a secret (a reset link, a session in its query), so only its host and path are
 * kept, and parts of the path that are long or hold a value are cut. The browser also gives a page without
 * a title its address as one, so addresses go out of titles too. The whole answer does reach this file: what
 * is dropped, is dropped here, before anything holds it. What is left can still be private: a name in a
 * title, a host, a short part of a path. The screen says so before it asks.
 */

/** An address as far as the phone keeps it. */
export interface Place {
  /** Null: not a web page. `kind` says what it is. */
  host: string | null;
  path: string;
  kind: "web" | "blank" | "failed" | "other";
}
export interface BrowserTab { title: string; place: Place; onScreen: boolean }

/**
 * Where the browser is, as far as the answer tells:
 * - `streamed`: Chromium on that computer, without a window. `tabs` are its tabs. Empty: nothing is open.
 * - `app`: a desktop app shows its own web view now. It has one page, and other sign-ins.
 * - `unclear`: set to the app's own view, and the answer is the same whether an app shows it or not.
 */
export interface BrowserSeen {
  engine: "streamed" | "app" | "unclear";
  /** The chat is set to the app's own view, but no app shows it, so these are the streamed tabs. */
  wantsApp: boolean;
  tabs: BrowserTab[];
  /** Tabs past the ones kept. */
  more: number;
  loading: boolean;
  /** Nothing is open: where it was last, and where it would go when somebody opens it. */
  last: Place | null;
}

export const MAX_TABS = 30;
const LONG = 32, HOLDS = /[;=@]|%(3b|3d|3f|23|40)/i;

export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** One line of somebody else's text: no control characters, nothing invisible or that turns the reading direction round. */
export const line = (x: unknown, most = 200): string =>
  (typeof x === "string" ? x.slice(0, most * 4).replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/g, " ").replace(/\s+/g, " ").trim().slice(0, most) : "");

export function placeOf(url: string): Place {
  const none = (kind: Place["kind"]): Place => ({ host: null, path: "", kind });
  if (!url || /^about:(blank|srcdoc)/i.test(url)) return none("blank");
  if (/^chrome-error:/i.test(url)) return none("failed");
  const m = /^https?:\/\/([^/?#\\]+)([^?#]*)/i.exec(url.slice(0, 4000));
  if (!m) return none("other");
  const host = line(m[1]!.slice(m[1]!.lastIndexOf("@") + 1), 120), parts = m[2]!.split("/");
  const path = line(parts.map((p) => (p.length > LONG || HOLDS.test(p) ? "…" : p)).join("/"), 120);
  if (!host) return none("other");
  return { host, path: path === "/" ? "" : path, kind: "web" };
}

/** A page's title without addresses. "": it has none, or its title is only its address. */
export function titleOf(title: string, url: string): string {
  const bare = (x: string) => x.toLowerCase().replace(/^www\./, ""), t = line(title, 800), host = bare(placeOf(url).host ?? "");
  if (host && bare(t).startsWith(host) && /^([/?#:]|$)/.test(bare(t).slice(host.length))) return "";
  return line(t.split(" ").map((w) => (/:\/\/|[?&#][^=]*=|\/.*[?#]./.test(w) || /:.*@/.test(w) ? "…" : w)).join(" ")).replace(/^…$/, "");
}

/** Null: not an answer this app knows. It then shows nothing, rather than half of it. */
export function readState(b: unknown): BrowserSeen | null {
  if (!isObject(b) || (b.mode !== "stream" && b.mode !== "native") || typeof b.url !== "string" || typeof b.title !== "string" || typeof b.loading !== "boolean" || !Array.isArray(b.tabs)) return null;
  const wants = b.mode === "native", tabs: BrowserTab[] = [];
  for (const t of b.tabs.slice(0, MAX_TABS)) {
    if (!isObject(t) || typeof t.url !== "string" || typeof t.title !== "string" || typeof t.active !== "boolean") return null;
    tabs.push({ title: titleOf(t.title, t.url), place: placeOf(t.url), onScreen: t.active });
  }
  if (tabs.length) return { engine: "streamed", wantsApp: wants, tabs, more: b.tabs.length - tabs.length, loading: b.loading, last: null };
  const none = { wantsApp: wants, tabs, more: 0, loading: false, last: b.url ? placeOf(b.url) : null };
  if (!wants) return { ...none, engine: "streamed" };
  // Without an app the desktop answers for a streamed browser with nothing open: no title, not loading,
  // and "can go back" and "can go forward" always true. Anything else can only be an app's own view.
  const app = b.title !== "" || b.loading || b.canBack === false || b.canForward === false;
  return app ? { ...none, engine: "app", tabs: [{ title: titleOf(b.title, b.url), place: placeOf(b.url), onScreen: true }], loading: b.loading, last: null } : { ...none, engine: "unclear" };
}
