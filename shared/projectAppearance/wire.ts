/**
 * What a desktop says about how a project looks, read from the source at 89bc66d1
 * (bridge/project_config.py, bridge/projectmarks.py, dashboard/server.py project/settings).
 *
 * A project is its desktop and its key ("/shop"), never its name, colour, place or order. The name
 * and the mark are display only there too: the folder isn't renamed and nothing on disk moves.
 */
import type { Level } from "../node/index.ts";

/** The routes in here and the lowest level each needs: node_peer.py ALLOW. A guest's phone is always at "run". */
export const APPEARANCE_ROUTES: readonly { method: "GET" | "POST"; path: string; level: Level }[] = [
  { method: "GET", path: "projects", level: "run" },
  { method: "GET", path: "project-mark/repo", level: "admin" },
  { method: "GET", path: "project-mark/logo/*", level: "admin" },
  { method: "POST", path: "project/settings", level: "admin" },
];
export const mayChange = (level: Level | null | undefined): boolean => level === "admin";

export type Plate = "light" | "dark" | "none";
export interface Mark {
  kind: "letters" | "icon" | "logo";
  /** "#rrggbb", or one of the theme's inks: "var(--acc)". */
  color?: string;
  icon?: string;
  /** "<sha256 of the bytes>.<ext>". Missing for a repository's picture that is gone. */
  logo?: string;
  /** The picture's path in the repository. The mark follows that file. */
  repo?: string;
  plate?: Plate;
  /** Worn because nothing is chosen: the repository's own icon. The desktop doesn't store it. */
  auto?: true;
  /** Chosen by one of the desktop's own passes and not by a person. */
  machine?: true;
  /** It holds something this app doesn't know, so it is drawn as far as that goes and never rewritten. */
  odd?: true;
}

export const LOGO = /^([0-9a-f]{64})\.(png|jpg|webp|svg)$/;
export const COLOR = /^(#[0-9a-f]{6}|var\(--[a-z0-9-]{1,24}\))$/i;
export const ICON = /^[a-z0-9-]{1,48}$/;
/** The desktop's own notes on a mark. A change by hand drops them there as well. */
const NOTES = ["source", "rv", "pick", "styled", "weighed_rv"];

export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** `key in map` would also find "constructor". */
export const own = (map: unknown, key: string): unknown => (isObject(map) && Object.hasOwn(map, key) ? map[key] : undefined);

/** A path inside the repository, as the desktop lists one. */
export const goodPath = (p: unknown): p is string => typeof p === "string" && p.length > 0 && p.length <= 1024
  && !/^\/|\\|\p{Cc}/u.test(p) && !p.split("/").some((s) => s === ".." || s === "." || s === "");

/** Null: no mark, which is letters. What can't be read is left out and makes the mark `odd`. */
export function readMark(raw: unknown): Mark | null {
  if (raw === undefined || raw === null) return null;
  if (!isObject(raw)) return { kind: "letters", odd: true };
  const m: Mark = { kind: "letters" };
  let odd = false;
  const take = (k: string, good: (v: unknown) => boolean, put: (v: never) => void) => {
    const v = raw[k];
    if (v === undefined || v === null || v === "" || v === false) return;
    if (good(v)) put(v as never); else odd = true;
  };
  const text = (re: RegExp) => (v: unknown) => typeof v === "string" && re.test(v);
  take("kind", (v) => v === "letters" || v === "icon" || v === "logo", (v) => { m.kind = v; });
  if (!raw.kind) odd = true;
  take("color", text(COLOR), (v) => { m.color = v; });
  take("icon", text(ICON), (v) => { m.icon = v; });
  take("logo", text(LOGO), (v) => { m.logo = v; });
  take("repo", goodPath, (v) => { m.repo = v; });
  take("plate", (v) => v === "light" || v === "dark" || v === "none", (v) => { m.plate = v; });
  take("auto", (v) => v === true, () => { m.auto = true; });
  if (raw.source) m.machine = true;
  const known = ["kind", "color", "icon", "logo", "repo", "plate", "auto", ...NOTES];
  if (Object.keys(raw).some((k) => !known.includes(k)) || (m.kind === "icon" && !m.icon) || (m.kind === "logo" && !m.logo && !m.repo)) odd = true;
  if (odd) m.odd = true;
  return m;
}

/** One project in one answer of GET projects. */
export interface Entry {
  /** The name it was given. Null: it goes by its folder's. */
  given: string | null;
  mark: Mark | null;
  /** Everything that says which project this is and how it looks, to see whether any of it moved. */
  print: string;
}
export interface Listing {
  /** The projects folder on that desktop. */
  base: string | null;
  /** False: a desktop from before marks. It would drop one without a word. */
  marks: boolean;
  names: boolean;
  entries: Map<string, Entry>;
}

const sorted = (x: unknown): unknown => (Array.isArray(x) ? x.map(sorted)
  : isObject(x) ? Object.keys(x).sort().map((k) => [k, sorted(x[k])]) : x);

/** Null when it isn't such an answer. Only listed projects count: the desktop keeps names of folders that are gone. */
export function readListing(body: unknown): Listing | null {
  if (!isObject(body) || !Array.isArray(body.projects)) return null;
  const base = typeof body.base === "string" ? body.base : null, entries = new Map<string, Entry>();
  for (const key of body.projects as unknown[]) {
    if (typeof key !== "string" || !key.startsWith("/")) continue;
    const name = own(body.names, key), raw = own(body.marks, key);
    entries.set(key, {
      given: typeof name === "string" && name ? name : null, mark: readMark(raw),
      print: JSON.stringify([base, key, own(body.remotes, key) ?? null, name ?? null, sorted(raw ?? null)]),
    });
  }
  return { base, marks: isObject(body.marks), names: isObject(body.names), entries };
}

export const folderName = (key: string): string => key.split("/").filter(Boolean).pop() ?? key;
/** Where it is there. The key of a folder outside the projects folder climbs out of it: "/../dotfiles". */
export const folderPath = (base: string | null, key: string): string => (base === null ? key
  : key.split("/").reduce((at, s) => (s === ".." ? at.slice(0, at.lastIndexOf("/")) : s ? `${at}/${s}` : at), base));

/**
 * What stands for a project when there is no picture: the initials of its first two words, or two
 * letters of one, as the dashboard has it. A name that starts with an emoji shows that emoji whole:
 * half a flag or a face without its skin is another sign.
 */
export function letters(name: string): string {
  const words = name.split(/[\s/_.-]+/).filter(Boolean).map((w) => w.match(CLUSTER) ?? []).filter((w) => w.length);
  const [a, b] = words;
  if (!a) return "?";
  if (EMOJI.test(a[0]!)) return a[0]!;
  return (b ? `${a[0]}${b[0]}` : a.slice(0, 2).join("")).toUpperCase();
}
const PICT = "\\p{Extended_Pictographic}(?:\\ufe0f|\\p{Emoji_Modifier})?";
const CLUSTER = new RegExp(`\\p{Regional_Indicator}{2}|${PICT}(?:\\u200d${PICT})*|[0-9#*]\\ufe0f?\\u20e3|[^\\p{M}\\u200d]\\p{M}*`, "gu");
const EMOJI = /^(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}|[0-9#*]️?⃣)/u;
