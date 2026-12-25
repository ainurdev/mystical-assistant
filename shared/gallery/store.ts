/**
 * Reads pictures from paired desktops and keeps a few, in memory only. One for the app.
 *
 * The only way out is NodeLink.bytes: signed, pinned, to the desktop the chat is on, no longer than
 * asked. There is no other fetch here, and an address somebody wrote is never followed: it goes back
 * to that desktop as a question, or nowhere.
 *
 * A place (one chat on one desktop) is shut until `allow` opens it with what the desktop said. When
 * that changes, or the desktop is forgotten, what was kept of it goes at once, and an answer still
 * on its way is thrown away when it lands, also when the same chat was opened again meanwhile.
 *
 * A picture written into the text is only a path in the chat's project. The desktop follows links in
 * it to anywhere under its work folder, another project's or another chat's pictures too, and the
 * answer doesn't say where it came from. So none is read until a person asked for that one, and one
 * press is one read. Uploads load by themselves: the desktop checks whose turn the real file is under.
 *
 * Nothing is asked twice by itself. Two at a time, what is open full screen first.
 */
import { linkCode, type NodeLink } from "../node/index.ts";
import type { Access } from "./access.ts";
import type { Picture } from "./events.ts";
import { bytesOf, FRAMES, headOf } from "./head.ts";

export interface Place { nodeId: string; chatId: string }
export type Want = "thumb" | "full";
export type Why =
  | "unread"        // the desktop hasn't said yet whether this phone may
  | "level" | "other_machine" | "experimental"
  | "app"           // native has no `bytes`
  | "web"           // an address on the internet
  | "elsewhere"     // a path outside what a desktop hands out
  | "clip" | "kind" // a recording; a kind of picture this app doesn't open
  | "ask"           // named in a text: nobody knows where it leads, so a person asks for it first
  | "tap"           // too much for a small one; it opens full screen
  | "too_big" | "damaged" | "gone" | "removed"
  | "offline" | "wrong_machine" | "not_paired" | "address" | "refused" | "desktop";
export type Got =
  | { ok: true; uri: string; width: number; height: number; bytes: number }
  | { ok: false; why: Why };

interface Limit { bytes: number; pixels: number; side: number }
const MB = 1024 * 1024;
/**
 * Four bytes a pixel once decoded: 24 million is 96 MB, and Android refuses to draw 100. Past 8192
 * on a side some phones draw nothing and say nothing.
 */
export const FULL: Limit = { bytes: 10 * MB, pixels: 24_000_000, side: 8192 };
/** There is no small version to ask for, so a small one costs the whole file: only of what is small anyway. */
export const THUMB: Limit = { bytes: 1.5 * MB, pixels: 4_000_000, side: 8192 };
/** Characters of base64 kept over all desktops. */
const KEEP = 24 * MB;
const AT_ONCE = 2;
const TEXT = "/node/api/chat-images/file";

const no = (why: Why): Got => ({ ok: false, why });
const over = (s: { width: number; height: number }, l: Limit) => s.width * s.height > l.pixels || Math.max(s.width, s.height) > l.side;

/** Why a picture can't be asked for, or null when it can. */
export function blocked(p: Picture, access: Access | null | undefined): Why | null {
  const s = p.source;
  if (s.from === "phone") return null;
  const path = s.from === "upload" ? s.path : s.address;
  // The desktop cuts blanks off the ends first, so " /etc" is a whole path to it.
  if (/^[\s\u0085]|[\s\u0085]$/.test(path)) return "elsewhere";
  if (s.from === "upload" && path.startsWith("node:")) return "other_machine";
  if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(path)) return /^(https?:)?\/\//i.test(path) ? "web" : "elsewhere";
  // shortcut: a text's picture only by its path in the project. The desktop's own window also takes a
  // whole path, which an agent may write to any picture under its work folder. Allow those here once the owner wants it.
  // eslint-disable-next-line no-control-regex
  if ((s.from === "upload") !== path.startsWith("/") || /^~|\\|[\u0000-\u001f]|(^|\/)\.\.(\/|$)/.test(path)) return "elsewhere";
  // An option's picture is a copy in its own turn's folder. What the agent wrote and nobody copied could name another chat's.
  if (p.kind === "option" && !path.includes(`/${p.turn}/`)) return "elsewhere";
  if (/\.(webm|mp4|mov|m4v)$/i.test(path)) return "clip";
  if (!/\.(png|jpe?g|gif|webp)$/i.test(path)) return "kind";
  if (!access) return "unread";
  if (!access.uploads) return access.why;
  if (s.from === "text" && access.text !== true) return access.text;
  return p.size && over(p.size, FULL) ? "too_big" : null;
}

export interface Pictures {
  /** What the desktop lets this phone see of a chat, or null when that isn't known (any more). */
  allow(at: Place, access: Access | null): void;
  /**
   * `drop` when nobody waits for it any more. Never rejects. `asked`: a person pressed for this very
   * picture, having read why. Never for a row drawn, a scroll, the gallery opening or Next.
   */
  load(at: Place, p: Picture, want: Want, asked?: boolean): { done: Promise<Got>; drop(): void };
  /** After "Forget this desktop", a new pairing, or with null for every desktop. */
  forget(nodeId: string | null): void;
  /** The system is short of memory. What is on screen stays there. */
  trim(): void;
  /** The chat was opened, and `latest` is its newest event's time there. Tool pictures after it count as new. The first call for a chat is the one that counts. */
  opened(at: Place, latest: number): void;
  isNew(at: Place, p: Picture): boolean;
  seen(at: Place, p: Picture): void;
  /** The next one after `from` that wasn't seen, round the end, or -1. */
  nextNew(at: Place, all: readonly Picture[], from: number): number;
  subscribe(changed: () => void): () => void;
  /** Moves with every change. */
  version(): number;
  /** Moves only when what may be seen changed: what was loaded before it has to be asked for anew. */
  gate(): number;
}

interface Flight { id: string; place: string; at: Place; path: string; want: Want; waiting: number; dead: boolean; done: Promise<Got>; settle: (g: Got) => void }

export function createPictures({ link }: { link: Pick<NodeLink, "bytes"> }): Pictures {
  const open = new Map<string, Access>(), kept = new Map<string, { place: string; got: Got & { ok: true } }>();
  const flights = new Map<string, Flight>(), line: Flight[] = [];
  const seen = new Map<string, { since: number; keys: Set<string> }>(), subs = new Set<() => void>();
  /** Desktops that said they removed this phone. */
  const gone = new Set<string>();
  let busy = 0, version = 0, gate = 0;
  const placeOf = (at: Place) => `${at.nodeId}\n${at.chatId}`;
  const changed = () => { version++; for (const f of [...subs]) f(); };
  const gated = () => { gate++; changed(); };

  function drop(mine: (place: string) => boolean) {
    for (const [id, k] of kept) if (mine(k.place)) kept.delete(id);
    for (const [key, f] of flights) if (mine(f.place)) { f.dead = true; flights.delete(key); f.settle(no("unread")); }
  }
  function keep(id: string, place: string, got: Got & { ok: true }) {
    if (got.uri.length > KEEP / 2) return;
    kept.delete(id);
    kept.set(id, { place, got });
    let all = 0;
    for (const k of kept.values()) all += k.got.uri.length;
    for (const [old, k] of kept) { if (all <= KEEP) break; all -= k.got.uri.length; kept.delete(old); }
  }

  /** The head decides what it is, not the desktop's word for it. */
  function read(base64: string): Got {
    const bytes = bytesOf(base64), head = headOf(base64);
    if (bytes > FULL.bytes) return no("too_big");
    if (!head) return no("damaged");
    return over(head, FULL) || (head.frames ?? 1) > FRAMES ? no("too_big") : { ok: true, uri: `data:${head.mime};base64,${base64}`, width: head.width, height: head.height, bytes };
  }
  const fits = (got: Got, want: Want): Got => (want === "thumb" && got.ok && (got.bytes > THUMB.bytes || over(got, THUMB)) ? no("tap") : got);

  async function ask(f: Flight): Promise<Got> {
    let got;
    try {
      got = await link.bytes!({ nodeId: f.at.nodeId, path: f.path, maxBytes: (f.want === "full" ? FULL : THUMB).bytes });
    } catch (e) { // its words can hold an address: only the code is used
      const code = linkCode(e);
      return no(code === "wrong_machine" || code === "not_paired" || code === "address" ? code : "offline");
    }
    if ("base64" in got) return /^image\//i.test(got.contentType) ? read(got.base64) : no("desktop");
    switch (got.status) {
      case 401: {
        const removed = (got.body as { why?: unknown } | null)?.why === "unpaired";
        // Only its own answer: a forgotten desktop's late one says nothing about the pairing there is now.
        if (removed && !f.dead) { f.settle(no("removed")); gone.add(f.at.nodeId); shut(f.at.nodeId); }
        return no(removed ? "removed" : "refused");
      }
      case 403:
        // Shut until the desktop says something new about this phone: asking again would only get another no.
        if (!f.dead) { f.settle(no("level")); open.set(f.place, f.path.startsWith(TEXT) ? { uploads: true, text: "level" } : { uploads: false, why: "level" }); drop((p) => p === f.place); gated(); }
        return no("level");
      case 404: return no("gone");
      case 413: return no(f.want === "thumb" ? "tap" : "too_big");
      default: return no("desktop");
    }
  }
  function next() {
    while (busy < AT_ONCE && line.length) {
      // Then the newest: that is the one just scrolled to.
      const full = line.findIndex((f) => f.want === "full"), f = line.splice(full < 0 ? line.length - 1 : full, 1)[0]!;
      if (f.dead) continue;
      busy++;
      void ask(f).then((got) => {
        busy--;
        if (!f.dead) {
          if (got.ok) keep(f.id, f.place, got);
          flights.delete(`${f.want} ${f.id}`);
        }
        f.settle(got); // of a dead one this says nothing: it was settled when it died
        next();
      });
    }
  }
  function fly(at: Place, id: string, path: string, want: Want): Flight {
    const key = `${want} ${id}`, there = flights.get(key);
    if (there) return there;
    let settle!: (g: Got) => void;
    const done = new Promise<Got>((r) => { settle = r; });
    const f: Flight = { id, place: placeOf(at), at, path, want, waiting: 0, dead: false, done, settle };
    flights.set(key, f);
    line.push(f);
    next();
    return f;
  }
  function shut(nodeId: string | null) {
    const mine = (place: string) => nodeId === null || place.startsWith(`${nodeId}\n`);
    for (const p of [...open.keys()]) if (mine(p)) open.delete(p);
    for (const p of [...seen.keys()]) if (mine(p)) seen.delete(p);
    drop(mine);
    gated();
  }

  return {
    allow(at, access) {
      const place = placeOf(at), was = open.get(place);
      if (JSON.stringify(was ?? null) === JSON.stringify(access)) return;
      if (access) { open.set(place, access); gone.delete(at.nodeId); } else open.delete(place);
      drop((p) => p === place);
      gated();
    },
    load(at, p, want, asked = false) {
      const now = (got: Got) => ({ done: Promise.resolve(got), drop() {} });
      if (p.source.from === "phone") {
        const b64 = p.source.read();
        return now(b64 === null ? no("gone") : fits(read(b64), want));
      }
      const why = blocked(p, open.get(placeOf(at)));
      if (why) return now(no(why === "unread" && gone.has(at.nodeId) ? "removed" : why));
      if (!link.bytes) return now(no("app"));
      if (want === "thumb" && p.size && over(p.size, THUMB)) return now(no("tap"));
      const path = p.source.from === "upload" ? `/node/api/attachment?path=${word(p.source.path)}`
        : `${TEXT}?session=${word(at.chatId)}&path=${word(p.source.address)}`;
      const id = `${placeOf(at)}\n${path}`, had = kept.get(id);
      if (had) { keep(id, had.place, had.got); return now(fits(had.got, want)); }
      if (p.source.from === "text" && !asked) return now(no("ask"));
      const f = flights.get(`full ${id}`) ?? fly(at, id, path, want);
      f.waiting++;
      let left = false;
      return { done: f.done.then((got) => fits(got, want)), drop() {
        if (left) return;
        left = true;
        // One under way can't be called back; one that waits needn't start.
        if (--f.waiting > 0 || !line.includes(f)) return;
        line.splice(line.indexOf(f), 1);
        flights.delete(`${f.want} ${f.id}`);
        f.dead = true;
        f.settle(no("unread"));
      } };
    },
    forget(nodeId) { if (nodeId === null) gone.clear(); else gone.delete(nodeId); shut(nodeId); },
    trim: () => kept.clear(),
    opened(at, latest) { const place = placeOf(at); if (!seen.has(place)) { seen.set(place, { since: latest, keys: new Set() }); changed(); } },
    isNew: (at, p) => fresh(placeOf(at), p),
    seen(at, p) { const place = placeOf(at); if (fresh(place, p)) { seen.get(place)!.keys.add(p.key); changed(); } },
    nextNew(at, all, from) {
      for (let k = 1; k < all.length; k++) { const i = (from + k) % all.length; if (fresh(placeOf(at), all[i]!)) return i; }
      return -1;
    },
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
    version: () => version,
    gate: () => gate,
  };

  /** What a tool brought back, as the desktop counts them: not what you sent, nor a figure. */
  function fresh(place: string, p: Picture): boolean {
    const s = seen.get(place);
    return !!s && !!p.tool && p.when !== undefined && p.when > s.since && !s.keys.has(p.key);
  }
}

/** encodeURIComponent throws on half an emoji. */
const word = (s: string): string => encodeURIComponent([...s].map((c) => (/^[\ud800-\udfff]$/.test(c) ? "�" : c)).join(""));
