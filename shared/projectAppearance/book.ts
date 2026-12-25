/**
 * What the paired desktops' projects look like now, in memory only. One for the app.
 *
 * It asks for no list of its own. `link` is the app's connection with this standing in it: the
 * desktop's answers to `projects` and `/node/info`, which the app reads anyway, are noted as they
 * pass. All of it is under the desktop's id and the project's key together, so "/shop" on two
 * desktops are two projects whatever they are called.
 *
 * A picture is asked for when something shows it, once, over NodeLink.bytes: signed, to that
 * desktop, by the sha256 its list named, no longer than LOGO_BYTES. Only a phone at "admin" may.
 * What failed isn't asked for again by a scroll. When a desktop is forgotten, turns this phone
 * away or changes what it may do, its pictures go at once and an answer on its way is dropped.
 */
import { linkCode, type Level, type LinkResponse, type NodeLink } from "../node/index.ts";
import { LOGO_BYTES, proveLogo } from "./picture.ts";
import { isObject, LOGO, mayChange, readListing, type Listing, type Mark } from "./wire.ts";

/** Why letters stand where the desktop shows a picture. */
export type NoPicture =
  | "level"     // needs "admin" on that desktop
  | "app"       // native has no `bytes`
  | "svg"       // a kind this app never opens
  | "gone"      // the desktop hasn't got it, or the repository's file went away
  | "too_big" | "damaged"
  | "full"      // enough pictures are kept already
  | "offline";  // no answer: a later list asks again, three times at most, and `retry` does
export type Picture =
  /** Known by name, and nobody asked yet or the answer is on its way. */
  | { state: "waiting" }
  | { state: "ready"; uri: string }
  | { state: "none"; why: NoPicture };

/** One object for each, so a screen can compare them. */
const WAITING: Picture = { state: "waiting" };
const NONE = Object.fromEntries((["level", "app", "svg", "gone", "too_big", "damaged", "full", "offline"] as const).map((why) => [why, { state: "none", why }])) as Record<NoPicture, Picture>;
/** Characters of data URI kept over all desktops: some 200 usual logos. Past it the rest stays letters, so a long list can't push pictures out and fetch them again as it scrolls. */
const KEEP = 12 * 1024 * 1024;
const AT_ONCE = 2;

interface Shelf {
  /** Moves when what was known of this desktop stopped counting. */
  era: number;
  level: Level | null;
  list: Listing | null;
  pictures: Map<string, Picture>;
  /** How often a logo got no answer. */
  missed: Map<string, number>;
  /** When the requests behind `level` and `list` set out. An answer to an older one is late. */
  levelAt: number; listAt: number;
}
interface Flight { shelf: Shelf; era: number; nodeId: string; logo: string; wanted: number }

export interface AppearanceBook {
  /** Give this one to everything above. */
  link: NodeLink;
  /** Null: that desktop hasn't listed such a project, so nothing is known. */
  mark(nodeId: string, key: string): Mark | null;
  level(nodeId: string): Level | null;
  picture(nodeId: string, logo: string): Picture;
  /** Something shows this logo. Call what comes back when it no longer does. */
  want(nodeId: string, logo: string): () => void;
  /** A person asked for what failed on that desktop once more. */
  retry(nodeId: string): void;
  /** Unpaired, paired anew, or with null every desktop. */
  forget(nodeId: string | null): void;
  /** The system is short of memory. What is on screen is asked for anew. */
  trim(): void;
  /** What was read before this no longer says how things are: a change was just sent. */
  outdate(nodeId: string): void;
  /** Stays the same number until this phone's pairing or access there changes. */
  era(nodeId: string): number;
  subscribe(changed: () => void): () => void;
  version(): number;
}

export function createAppearanceBook(link: NodeLink): AppearanceBook {
  const shelves = new Map<string, Shelf>(), subs = new Set<() => void>(), flights = new Map<string, Flight>(), line: Flight[] = [];
  let clock = 0, eras = 0, version = 0, busy = 0;
  const told = () => { version++; for (const f of [...subs]) f(); };
  const shelf = (id: string): Shelf => {
    let s = shelves.get(id);
    if (!s) shelves.set(id, s = { era: ++eras, level: null, list: null, pictures: new Map(), missed: new Map(), levelAt: 0, listAt: 0 });
    return s;
  };
  function empty(id: string): void {
    const s = shelf(id), now = ++clock;
    Object.assign(s, { era: ++eras, level: null, list: null, pictures: new Map(), missed: new Map(), levelAt: now, listAt: now });
    for (const [k, f] of flights) if (f.shelf === s) flights.delete(k);
    told();
  }
  /** Only a phone below "admin" is refused these. Pictures go now, those on their way too, and none is asked for until the desktop says who this phone is. */
  function refused(id: string, logo?: string): void {
    const s = shelf(id);
    Object.assign(s, { era: ++eras, level: null, levelAt: ++clock, pictures: new Map(logo ? [[logo, NONE.level]] : []), missed: new Map() });
    for (const [k, f] of flights) if (f.shelf === s) flights.delete(k);
    told();
  }
  function setLevel(id: string, level: Level): void {
    const s = shelf(id);
    if (s.level === level) return;
    const first = s.level === null;
    s.level = level;
    // The first word on it changes nothing that was known; any later one does.
    if (!first) { s.era = ++eras; s.pictures = new Map(); s.missed.clear(); for (const [k, f] of flights) if (f.shelf === s) flights.delete(k); }
    told();
  }
  function setList(s: Shelf, list: Listing): void {
    const looks = (l: Listing | null) => l && JSON.stringify([...l.entries].map(([k, e]) => [k, e.mark]));
    const same = looks(s.list) === looks(list);
    if (!same) s.list = list; // otherwise the marks stay the very same objects, and nothing is drawn anew
    let again = false;
    for (const [logo, p] of s.pictures) if (p.state === "none" && p.why === "offline" && (s.missed.get(logo) ?? 0) < 3) { s.pictures.delete(logo); again = true; }
    if (same) { if (again) told(); return; }
    const named = new Set([...list.entries.values()].map((e) => e.mark?.logo));
    for (const logo of s.pictures.keys()) if (!named.has(logo)) s.pictures.delete(logo);
    told();
  }
  /** Any answer of a desktop, by the request it belongs to. */
  function heard(id: string, path: string, at: number, era: number, got: LinkResponse): void {
    const s = shelf(id), body = got.body;
    if (s.era !== era) return;
    if (got.status === 401 && isObject(body) && body.why === "unpaired") return empty(id);
    const bare = path.split("?", 1)[0];
    if (got.status === 403 && (bare === "/node/api/project/settings" || bare === "/node/api/project-mark/repo")) return refused(id);
    if (got.status !== 200 || !isObject(body)) return;
    if (bare === "/node/info" && at > s.levelAt && body.id === id && (body.level === "run" || body.level === "work" || body.level === "admin")) {
      s.levelAt = at;
      setLevel(id, body.level);
    } else if (bare === "/node/api/projects" && at > s.listAt) {
      const list = readListing(body);
      if (list) { s.listAt = at; setList(s, list); }
    }
  }

  const kept = () => { let n = 0; for (const s of shelves.values()) for (const p of s.pictures.values()) if (p.state === "ready") n += p.uri.length; return n; };
  async function fetchOne(f: Flight): Promise<Picture> {
    const none = (why: NoPicture): Picture => NONE[why];
    let got;
    try {
      got = await link.bytes!({ nodeId: f.nodeId, path: `/node/api/project-mark/logo/${f.logo}`, maxBytes: LOGO_BYTES });
    } catch (e) { // its words can hold an address: only the code is looked at
      return none(linkCode(e) === "not_paired" ? "level" : "offline");
    }
    if (!("base64" in got)) {
      if (f.era === f.shelf.era && got.status === 401) heard(f.nodeId, "", 0, f.era, got);
      if (f.era === f.shelf.era && got.status === 403) refused(f.nodeId, f.logo);
      return none(got.status === 403 || got.status === 401 ? "level" : got.status === 404 ? "gone" : got.status === 413 ? "too_big" : "offline");
    }
    if (!/^image\//i.test(got.contentType)) return none("damaged");
    const is = await proveLogo(f.logo, got.base64);
    return is.ok ? { state: "ready", uri: is.uri } : none(is.why);
  }
  const keyOf = (f: { nodeId: string; logo: string }) => `${f.nodeId}\n${f.logo}`;
  function next(): void {
    while (busy < AT_ONCE && line.length) {
      const f = line.shift()!;
      if (flights.get(keyOf(f)) !== f) continue;
      // Scrolled past before its turn came.
      if (!f.wanted) { flights.delete(keyOf(f)); continue; }
      busy++;
      void fetchOne(f).then((p) => {
        busy--;
        if (flights.get(keyOf(f)) === f && f.shelf.era === f.era) {
          flights.delete(keyOf(f));
          if (p.state === "none" && p.why === "offline") f.shelf.missed.set(f.logo, (f.shelf.missed.get(f.logo) ?? 0) + 1);
          f.shelf.pictures.set(f.logo, p.state === "ready" && kept() + p.uri.length > KEEP ? NONE.full : p);
          told();
        }
        next();
      });
    }
  }
  /** What can be said without asking. */
  function known(id: string, logo: string): Picture | null {
    const name = LOGO.exec(logo), s = shelves.get(id);
    if (!name) return NONE.damaged;
    if (name[2] === "svg") return NONE.svg;
    if (!link.bytes) return NONE.app;
    if (s?.level && !mayChange(s.level)) return NONE.level;
    return s?.pictures.get(logo) ?? null;
  }

  const made: NodeLink = {
    async request(r) {
      const s = shelf(r.nodeId), at = ++clock, era = s.era, got = await link.request(r);
      if (r.method === "GET" || got.status === 401 || got.status === 403) heard(r.nodeId, r.path, at, era, got);
      return got;
    },
  };
  if (link.bytes) made.bytes = (r) => link.bytes!(r);

  return {
    link: made,
    mark: (id, key) => shelves.get(id)?.list?.entries.get(key)?.mark ?? null,
    level: (id) => shelves.get(id)?.level ?? null,
    picture: (id, logo) => known(id, logo) ?? WAITING,
    want(id, logo) {
      const s = shelf(id);
      if (known(id, logo) || !mayChange(s.level)) return () => {};
      const key = `${id}\n${logo}`;
      let f = flights.get(key);
      if (!f) { flights.set(key, f = { shelf: s, era: s.era, nodeId: id, logo, wanted: 0 }); line.push(f); }
      const mine = f;
      mine.wanted++;
      next();
      let left = false;
      return () => { if (!left) { left = true; mine.wanted--; } };
    },
    retry(id) {
      const s = shelves.get(id);
      if (!s) return;
      for (const [logo, p] of s.pictures) if (p.state === "none" && p.why !== "svg") s.pictures.delete(logo);
      s.missed.clear();
      told();
    },
    forget(id) { for (const x of id === null ? [...shelves.keys()] : [id]) empty(x); },
    trim() { for (const s of shelves.values()) for (const [logo, p] of s.pictures) if (p.state === "ready") s.pictures.delete(logo); told(); },
    outdate(id) { shelf(id).listAt = ++clock; },
    era: (id) => shelf(id).era,
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
    version: () => version,
  };
}
