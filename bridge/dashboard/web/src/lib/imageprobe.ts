/* Does this address load? Asked of the browser (an offscreen Image), once per URL, and
   remembered, so a keystroke in the composer never re-fetches and a turn the virtualizer
   remounts knows its images' sizes before they decode, and doesn't jump.

   A miss is only remembered briefly: a file can appear (an agent just wrote it, an
   address was typed before the file was saved), and a yes keeps until something says
   otherwise, which is an <img> failing on it (dropImage). */

export type Seen =
  | { state: "ok"; width: number; height: number }
  | { state: "bad"; at: number };

const BAD_TTL = 10_000;
const TIMEOUT = 15_000;
const KEEP = 1000;

const seen = new Map<string, Seen>();
const flying = new Map<string, Promise<Seen>>();

// The sizes that loaded are kept across reloads too (localStorage): a picture written in
// an answer has no size anywhere but in its own bytes, and a chat on another machine
// brings those slowly, so on a fresh window the first time you scrolled up past one it
// was 0px tall, then its full height, and shoved the page (tools/wheel-probe.mjs).
// Misses aren't kept: they're meant to be asked again.
const STORE = "mystical.imgsizes";
let saving = false;
try {
  const kept = JSON.parse(globalThis.localStorage?.getItem(STORE) ?? "[]") as [string, number, number][];
  for (const [url, width, height] of kept) seen.set(url, { state: "ok", width, height });
} catch { /* unreadable or absent: start empty */ }
function save() {
  if (saving || !globalThis.localStorage) return;
  saving = true;
  setTimeout(() => {
    saving = false;
    const ok: [string, number, number][] = [];
    for (const [url, s] of seen) if (s.state === "ok" && !url.startsWith("blob:") && !url.startsWith("data:")) ok.push([url, s.width, s.height]);
    try { localStorage.setItem(STORE, JSON.stringify(ok.slice(-KEEP))); } catch { /* full: the in-memory map still serves */ }
  }, 1000);
}

function remember(url: string, s: Seen) {
  seen.delete(url);
  seen.set(url, s);
  // Oldest first: a Map iterates in insertion order.
  if (seen.size > KEEP) seen.delete(seen.keys().next().value as string);
}

export const knownImage = (url: string) => seen.get(url);

/** True when a probe would tell us something: never asked, or a miss gone stale. */
export function worthProbing(url: string): boolean {
  if (flying.has(url)) return false;
  const s = seen.get(url);
  return !s || (s.state === "bad" && Date.now() - s.at > BAD_TTL);
}

export function noteImage(url: string, width: number, height: number) {
  if (!(width > 0 && height > 0)) return;
  const was = seen.get(url);
  if (was?.state === "ok" && was.width === width && was.height === height) return;
  remember(url, { state: "ok", width, height });
  save();
}

/** It was fine, and now an <img> failed on it: it's gone. */
export function dropImage(url: string) {
  standIns.delete(url);
  remember(url, { state: "bad", at: Date.now() });
}

// A picture you just pasted is already in this window: drawn from its own bytes (a blob
// URL) while the copy it was saved as is still on its way, so it shows at once, even when
// the chat's files are on another machine.
// shortcut: the blob URLs are never revoked; a few pasted pictures per window, gone on reload.
const standIns = new Map<string, string>();

/** `url` is known to load, and `local` draws it meanwhile. */
export function lendImage(url: string, local: string, width: number, height: number) {
  standIns.set(url, local);
  noteImage(url, width, height);
}

/** What an <img> for `url` loads: the bytes this window already has, or the url. */
export const shownSrc = (url: string) => standIns.get(url) ?? url;

export function probeImage(url: string): Promise<Seen> {
  const going = flying.get(url);
  if (going) return going;
  const p = new Promise<Seen>((resolve) => {
    const img = new Image();
    // A person typed this address, and the host it names still needn't learn the page.
    img.referrerPolicy = "no-referrer";
    const done = (s: Seen) => {
      clearTimeout(t);
      img.onload = img.onerror = null;
      flying.delete(url);
      remember(url, s);
      resolve(s);
    };
    const t = window.setTimeout(() => done({ state: "bad", at: Date.now() }), TIMEOUT);
    img.onload = () => done({ state: "ok", width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => done({ state: "bad", at: Date.now() });
    img.src = url;
  });
  flying.set(url, p);
  return p;
}
