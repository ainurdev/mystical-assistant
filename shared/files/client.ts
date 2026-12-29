/**
 * The files of one checkout on one desktop, over the same `NodeLink` as shared/node.
 *
 * A desktop asked for a worktree that is gone answers from the main checkout and doesn't say so
 * (wire.ts). So every call takes a `Place`: desktop, project, folder and branch, as they were when
 * the person opened it. A folder's answer has to name that folder. A file's or a search's names
 * none, so the list of worktrees is read before and after it. When either look doesn't show the
 * same folder on the same branch, the answer is thrown away and the call is "moved". Nothing here
 * looks for another place to go on in.
 *
 * Saving needs a desktop that checks all of that itself, at the moment it writes: proposed.ts. On
 * any other one `save` sends nothing. It never sends twice either. After "uncertain" read the
 * file again (edits.ts does), and let the person decide.
 */
import { problemOf, type ErrorBody, type Level, type Method, type NodeInfo, type NodeLink, type Problem, type RefusalWhy } from "../node/index.ts";
import { savesFiles, type FileSave, type FileSaved, type ProposedReadMarks, type SaveRefusal } from "./proposed.ts";
import { HITS_MAX, QUERY_MAX, type FolderWire, type HitsWire, type NamesWire, type PlacesWire, type ReadWire } from "./wire.ts";

// ── What a screen gets ───────────────────────────────────────────────────────

/** One checkout, as it was when it was opened. The `Checkout` of shared/projects fits. */
export interface Place {
  nodeId: string;
  project: string;
  /** Its folder on that desktop. This names it: a branch can move to another. */
  path: string;
  /** Null: on no branch. */
  branch: string | null;
  /** The project's own folder. */
  main: boolean;
}
/** One exact file another panel asks for. What shared/git hands out (`{ place, path }`) fits. */
export interface FileTarget { place: Place; path: string; /** Show this line, from 1. It chooses nothing: the file is `place` and `path`. */ line?: number }
export type FilesProblem =
  | Problem
  /** That desktop doesn't have this. Trying again won't help. */
  | { kind: "unavailable"; message: string }
  /** The checkout isn't what was opened any more, or the desktop went to another. Nothing of what came back is shown. */
  | { kind: "moved"; message: string }
  /** The file there isn't the one this edit started from. Nothing was written. */
  | { kind: "changed"; message: string }
  /** The desktop looked and said no: not a file, gone, or outside the checkout. */
  | { kind: "declined"; message: string };
export type FilesResult<T> = { ok: true; value: T } | { ok: false; problem: FilesProblem };

export interface Folder { path: string; folders: string[]; files: string[] }
export interface OpenPlace {
  place: Place;
  level: Level;
  /** The desktop offers the save of proposed.ts. */
  saves: boolean;
  top: Folder;
  /** Paths git ignores there; a folder ends in "/". */
  ignored: string[];
}
export interface Hit { path: string; line: number; text: string }

interface FileBase {
  place: Place;
  /** As it was asked for. */
  path: string;
  /** The file that was read, when `path` is a link to it. */
  target: string | null;
  size: number;
  /** The desktop itself said that it read in this folder and on this branch. None does today: then the place was only the same right before and right after. */
  confirmed: boolean;
}
export interface TextFile extends FileBase { kind: "text"; text: string; /** Null on every desktop there is today. */ version: string | null }
export type OpenFile =
  | TextFile
  | (FileBase & { kind: "image"; uri: string })
  /** Over the desktop's own limit: 1 MB for text, 8 MB for a picture. */
  | (FileBase & { kind: "large" })
  | (FileBase & { kind: "other"; mime: string | null });

/** Why this file can't be edited here, or null when it can. */
export type ReadOnlyWhy =
  | "desktop"   // it has no save that is safe
  | "link"      // the text is another file's: open that one
  | "encoding"  // not all of it was UTF-8, so a save would change bytes nobody touched
  | "lines"     // Windows and other line ends mixed: a phone's text field would level them
  | "long";     // more than a phone's text field takes

export interface FilesClient {
  readonly nodeId: string;
  /** Needs work. `folder`: the checkout's own path, as the desktop gave it (a chat's `cwd`). Never a guess. */
  open(project: string, folder: string): Promise<FilesResult<OpenPlace>>;
  folder(place: Place, path: string): Promise<FilesResult<Folder>>;
  /** Every file git doesn't ignore, by path. */
  names(place: Place): Promise<FilesResult<string[]>>;
  /** `more`: it stopped at its limit. */
  search(place: Place, words: string): Promise<FilesResult<{ hits: Hit[]; more: boolean }>>;
  read(place: Place, path: string): Promise<FilesResult<OpenFile>>;
  /** The file another panel named, for the project that is open: that one or a reason, never another one in its stead. */
  exact(target: FileTarget, project: string): Promise<FilesResult<OpenFile>>;
  /** One write, for one confirmed tap. The answer is the file as it is there now. */
  save(file: TextFile, text: string, sure: { confirmed: true }): Promise<FilesResult<TextFile>>;
}

/** Characters. A phone's text field gets slow long before the desktop's limit. */
export const EDIT_MAX = 200_000;
/** What the phone's own picture view draws. An SVG is text here, and never drawn. */
const PICTURES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp"]);

export const samePlace = (a: Place, b: Place): boolean => a.nodeId === b.nodeId && a.project === b.project && a.path === b.path && a.branch === b.branch;
export const placeName = (p: Place): string => (p.main ? `main checkout, on ${p.branch ?? "no branch"}` : p.branch ?? `${p.path}, on no branch`);

export function readOnly(file: TextFile): ReadOnlyWhy | null {
  if (file.target !== null) return "link";
  if (file.text.includes("�")) return "encoding";
  if (/\r/.test(file.text) && /(^|[^\r])\n|\r(?!\n)/.test(file.text)) return "lines";
  if (file.text.length > EDIT_MAX) return "long";
  return file.version === null ? "desktop" : null;
}

/** Why a path isn't one to ask for, or null. The desktop would show git's own folder; the app doesn't. */
export function badPath(path: string): string | null {
  const parts = path.split("/");
  if (!path || path.includes("\0") || parts.some((s) => s === "" || s === "." || s === "..")) return "not a path in the checkout";
  return parts[0]!.toLowerCase() === ".git" ? "git's own files aren't shown" : null;
}

/** Why a target isn't one to ask this desktop for while this project is open, or null. Nothing is sent to find out. */
export function misfit({ place, path }: FileTarget, nodeId: string, project: string): FilesProblem | null {
  const say = (message: string): FilesProblem => ({ kind: "invalid", message });
  if (place.nodeId !== nodeId) return say("That file is on another desktop, so it isn't opened here.");
  if (place.project !== project) return say("That file is of another project, so it isn't opened here.");
  const why = badPath(path);
  return why ? say(why) : null;
}

// ── The client ───────────────────────────────────────────────────────────────

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const areWords = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === "string");
const no = (problem: FilesProblem): { ok: false; problem: FilesProblem } => ({ ok: false, problem });
const bad = (message: string) => no({ kind: "invalid", message });
const moved = (message: string) => no({ kind: "moved", message });

/** As shared/node/client.ts reads a refusal. A 5xx to a write is no answer: the node port says 502 when its dashboard went quiet. */
function refusal(status: number, body: unknown, write: boolean): FilesProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = b.error || `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if (status === 403) return { kind: "access", message };
  // The dashboard's own words for a route it hasn't got.
  if (status === 404) return message === "not found" ? { kind: "unavailable", message: "this desktop doesn't have that" } : { kind: "not_found", message };
  if (status === 409 && write) {
    const why = b.why as SaveRefusal | undefined;
    if (why === "version") return { kind: "changed", message };
    if (why === "checkout") return { kind: "moved", message: "The desktop says this checkout isn't what it was. Nothing was written." };
    if (why === "file") return { kind: "declined", message };
  }
  if (status === 409) return { kind: "conflict", message };
  if (status === 400 && message === "invalid project") return { kind: "not_found", message: "That project isn't there any more." };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: write ? "uncertain" : "desktop", message };
}

export function createFilesClient(link: NodeLink, nodeId: string): FilesClient {
  async function ask<T>(method: Method, sub: string, query: Record<string, string>, check: (b: Record<string, unknown>) => boolean, body?: unknown): Promise<FilesResult<T>> {
    const write = method === "POST";
    let path = sub === "node/info" ? "/node/info" : `/node/api/${sub}`, got;
    try {
      const q = Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
      if (q) path += `?${q}`;
    } catch {
      return bad("that name can't be sent");      // a file name there that isn't text
    }
    try {
      got = await link.request({ nodeId, method, path, ...(body === undefined ? {} : { body }) });
    } catch (e) {
      return no(problemOf(e, write));
    }
    if (got.status !== 200) return no(refusal(got.status, got.body, write));
    if (!isObject(got.body) || !check(got.body)) return no({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" });
    return { ok: true, value: got.body as T };
  }
  /** The branch goes along whenever there is one: it leads to the folder git has it in, also for the main checkout. */
  const at = (p: Place): Record<string, string> => ({ project: p.project, ...(p.branch ? { branch: p.branch } : {}) });

  /** The checkout in this folder, as git lists it now. */
  async function find(project: string, folder: string): Promise<FilesResult<Place>> {
    const got = await ask<PlacesWire>("GET", "git/worktrees", { project }, (b) => Array.isArray(b.worktrees));
    if (!got.ok) return got;
    const { worktrees } = got.value;
    // Without the list there is no telling which folder an answer is from.
    if (!worktrees.length) return no({ kind: "declined", message: "That desktop lists no checkouts for this project. It has no git, or git didn't answer. Its files can't be shown safely." });
    const w = worktrees.find((x) => x.path === folder);
    if (!w) return moved(`${folder} isn't one of this project's checkouts now. It may have been removed.`);
    if (w.rel === null) return no({ kind: "declined", message: "That desktop doesn't let this phone work in that folder." });
    const branch = w.detached || !w.branch ? null : w.branch;
    if (!branch && !w.is_main) return no({ kind: "declined", message: "That worktree is on no branch, and the desktop can't be asked for its files then." });
    return { ok: true, value: { nodeId, project, path: w.path, branch, main: w.is_main } };
  }
  /** Null when the place is as it was opened. */
  async function off(p: Place): Promise<{ ok: false; problem: FilesProblem } | null> {
    if (p.nodeId !== nodeId) return bad("that checkout is on another desktop");
    const now = await find(p.project, p.path);
    if (!now.ok) return now;
    if (now.value.main !== p.main) return moved(`${p.path} isn't the checkout that was meant.`);
    return samePlace(now.value, p) ? null : moved(`${p.path} is on ${now.value.branch ?? "no branch"} now, not on ${p.branch ?? "no branch"}.`);
  }
  /** For answers that don't say where they are from: the same place right before and right after. */
  async function held<T>(p: Place, act: () => Promise<FilesResult<T>>): Promise<FilesResult<T>> {
    const before = await off(p);
    if (before) return before;
    const got = await act();
    return got.ok ? await off(p) ?? got : got;
  }
  /** For those that do. */
  async function rooted<T extends { root: string }>(p: Place, act: () => Promise<FilesResult<T>>): Promise<FilesResult<T>> {
    if (p.nodeId !== nodeId) return bad("that checkout is on another desktop");
    const [got, wrong] = await Promise.all([act(), off(p)]);
    if (wrong) return wrong;
    return got.ok && got.value.root !== p.path ? moved(`The desktop answered from ${got.value.root} and not from ${p.path}.`) : got;
  }
  const level = (p: Place, path: string) => rooted(p, () => ask<FolderWire>("GET", "files/tree", { ...at(p), dir: path || "/" },
    (b) => areWords(b.dirs) && areWords(b.leaves) && areWords(b.ignored) && typeof b.root === "string" && b.dir === path));
  const asFolder = (path: string, w: FolderWire): Folder => ({ path, folders: w.dirs, files: w.leaves });
  /** Who answers, and what this phone may do there now. */
  async function info(): Promise<FilesResult<NodeInfo>> {
    const got = await ask<NodeInfo>("GET", "node/info", {}, (b) => typeof b.id === "string" && ["run", "work", "admin"].includes(b.level as string));
    if (!got.ok) return got;
    if (got.value.id !== nodeId) return no({ kind: "wrong_machine", message: "another desktop answered" });
    return got.value.level === "run" ? no({ kind: "access", message: "this phone may only run chats there" }) : got;
  }

  const client: FilesClient = {
    nodeId,
    async open(project, folder) {
      const who = await info();
      if (!who.ok) return who;
      const place = await find(project, folder);
      if (!place.ok) return place;
      const top = await level(place.value, "");
      if (!top.ok) return top;
      return { ok: true, value: { place: place.value, level: who.value.level, saves: savesFiles(who.value), top: asFolder("", top.value), ignored: top.value.ignored } };
    },
    async folder(place, path) {
      const why = badPath(path);
      if (why) return bad(why);
      const got = await level(place, path);
      return got.ok ? { ok: true, value: asFolder(path, got.value) } : got;
    },
    async names(place) {
      const got = await rooted(place, () => ask<NamesWire>("GET", "files/tree", { ...at(place), ignored: "0" }, (b) => areWords(b.files) && typeof b.root === "string"));
      return got.ok ? { ok: true, value: got.value.files } : got;
    },
    async search(place, words) {
      const q = words.trim();
      if (q.length < 2) return bad("Search for at least two characters.");
      if (q.length > QUERY_MAX) return bad(`Search for at most ${QUERY_MAX} characters.`);
      const got = await held(place, () => ask<HitsWire>("GET", "files/grep", { ...at(place), q },
        (b) => Array.isArray(b.hits) && b.hits.every((h) => isObject(h) && typeof h.path === "string" && typeof h.line === "number" && typeof h.text === "string")));
      return got.ok ? { ok: true, value: { hits: got.value.hits, more: got.value.hits.length >= HITS_MAX } } : got;
    },
    async read(place, path) {
      const why = badPath(path);
      if (why) return bad(why);
      const got = await held(place, () => ask<ReadWire>("GET", "files/read", { ...at(place), path },
        (b) => b.ok === false || (b.ok === true && typeof b.path === "string" && typeof b.content === "string" && typeof b.size === "number")));
      if (!got.ok) return got;
      const w = got.value;
      if (!w.ok) {
        return no({ kind: "declined", message: w.error === "path escapes workspace" ? "That is a link to somewhere outside this checkout. It isn't opened."
          : w.error === "not a file" ? "There is no file to open there. It is gone, or it is a folder, a submodule, or a link to one." : w.error });
      }
      if (badPath(w.path)) return no({ kind: "declined", message: "That is a link to a file that isn't shown here." });
      const marks = w as Partial<ProposedReadMarks>;
      if (marks.root !== undefined && (marks.root !== place.path || marks.branch !== (place.branch ?? ""))) return moved(`The desktop read that file in ${marks.root} and not in ${place.path}.`);
      const base: FileBase = { place, path, target: w.path === path ? null : w.path, size: w.size, confirmed: marks.root !== undefined };
      if (w.too_large) return { ok: true, value: { ...base, kind: "large" } };
      if (w.media !== undefined && w.mime && PICTURES.has(w.mime)) {
        const head = `data:${w.mime};base64,`;
        return w.media.startsWith(head) && !/[^A-Za-z0-9+/=]/.test(w.media.slice(head.length)) ? { ok: true, value: { ...base, kind: "image", uri: w.media } }
          : no({ kind: "desktop", message: "a picture this app can't read" });
      }
      if (w.binary) return { ok: true, value: { ...base, kind: "other", mime: w.mime ?? null } };
      return { ok: true, value: { ...base, kind: "text", text: w.content, version: marks.root !== undefined && typeof marks.version === "string" && marks.version ? marks.version : null } };
    },
    async exact(target, project) {
      const wrong = misfit(target, nodeId, project);
      if (wrong) return no(wrong);
      const { path } = target, { path: folder, branch, main } = target.place;   // and nothing else that came along with it
      const who = await info();
      if (!who.ok) return who;
      const got = await client.read({ nodeId, project, path: folder, branch, main }, path);
      if (got.ok && got.value.target !== null) return no({ kind: "declined", message: `${path} is a link to ${got.value.target}. The file it leads to isn't opened in its place.` });
      return got;
    },
    async save(file, text, sure) {
      const { place, path, version } = file;
      if (sure?.confirmed !== true) return bad("saving needs a person's yes");
      if (place.nodeId !== nodeId) return bad("that file is on another desktop");
      const why = readOnly(file), wrong = badPath(path);
      if (wrong) return bad(wrong);
      if (why === "desktop" || version === null) return no({ kind: "unavailable", message: "this desktop has no save that is safe from a phone" });
      if (why) return bad("this file can't be edited here");
      if (text.length > EDIT_MAX) return bad(`Use at most ${EDIT_MAX.toLocaleString("en")} characters.`);
      if (/\0|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text)) return bad("There is a character in the text that can't be saved.");
      // Both again, right before: the access or the desktop itself may be another by now.
      const who = await info();
      if (!who.ok) return who;
      if (!savesFiles(who.value)) return no({ kind: "unavailable", message: "this desktop has no save that is safe from a phone" });
      const gone = await off(place);
      if (gone) return gone;
      const branch = place.branch ?? "", body: FileSave = { project: place.project, root: place.path, branch, path, base: version, content: text };
      const got = await ask<FileSaved>("POST", "files/save", {}, (b) => b.ok === true && typeof b.version === "string" && typeof b.size === "number", body);
      if (!got.ok) return got;
      const s = got.value;
      if (s.root !== place.path || s.branch !== branch || s.path !== path || !s.version) return no({ kind: "uncertain", message: "the desktop's answer names another file" });
      return { ok: true, value: { ...file, text, version: s.version, size: s.size } };
    },
  };
  return client;
}
