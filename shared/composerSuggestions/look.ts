/**
 * What a desktop is asked for suggestions, once per press, and why its answer may be used.
 *
 * What the desktop's own routes do at 89bc66d1, and what follows from it here:
 *  - `complete/paths` lists any folder of that machine, `~` and `/` too. For a project it can't find it lists
 *    the home folder, for a branch without a worktree the main checkout, and it doesn't say which. NOT ASKED.
 *  - `files/tree` falls back to the main checkout as well, but its answer names the folder it read (`root`).
 *    So it is asked instead, and its answer counts only when that is this very chat's folder.
 *  - `complete/symbols` doesn't name a folder either. Asked without a branch it can only be the project's
 *    own checkout, so it is asked for a chat that works there and for no other.
 *  - `commands` reads the project's own checkout, whatever worktree the chat is in. For a chat in a worktree
 *    the project's commands are left out, and the plugins, which the project's settings switch on.
 *
 * Where the chat works comes from its row and the project's worktrees, read for each press and, the row, once
 * more after it. The row can't be had without the newest prompt, which is dropped. Of the message being
 * typed nothing leaves but the folder part of a path, for `folder`, and the button names it.
 *
 * The link takes answers of up to 64 MB and can't be told less. So what is read of one has an end (LONGEST), a long
 * list is read in pieces with room for a letter between them, and a longer one isn't used at all.
 *
 * Nothing is asked by itself or twice. An answer is cut down to what fits the word before it is returned;
 * nothing is stored or logged.
 */
import { PAST_ALL } from "../node/helpers.ts";
import { linkCode, type NodeLink } from "../node/index.ts";
import { onClaude, ownChat, type Gate } from "./gate.ts";
import { pathOf } from "./spot.ts";
import { plain } from "./words.ts";

export type Ask =
  | { readonly k: "commands" }
  /** One level of the chat's checkout. `head` as it was typed. */
  | { readonly k: "folder"; readonly dir: string; readonly head: string }
  /** The checkout's file names, and in the project's own one the names its code defines. */
  | { readonly k: "names" };

export type Why =
  | "outside" | "odd"
  | "level"         // this phone's access there doesn't include it
  | "agent"         // commands are Claude's
  | "other_machine" | "origin" | "no_folder" | "gone" | "shut" | "detached" | "no_list"
  | "two"           // the agent went on in another checkout than the chat's
  | "moved"         // the chat isn't where this phone saw it, or went elsewhere meanwhile
  | "wrong_folder"  // the desktop read another folder than the chat's
  | "big"           // a longer list than is read here
  | "late" | "old" | "unread"
  | "offline" | "wrong_machine" | "not_paired" | "address" | "refused" | "removed";
export type Got<T> = { ok: true; value: T } | { ok: false; why: Why };

export interface Command { readonly name: string; readonly about: string; readonly scope: string }
export interface Found {
  readonly ask: Ask;
  /** Of the gate it was asked under. */
  readonly key: string;
  readonly commands: readonly Command[];
  /** In the folder asked for. */
  readonly entries: readonly { readonly name: string; readonly folder: boolean }[];
  /** Whole paths in the checkout. */
  readonly files: readonly string[];
  readonly names: readonly { readonly name: string; readonly file: string }[];
  /** worktree: the project's own commands, or the names in the code, can't be told for a worktree. most: there were more than are kept. names: they couldn't be read. cut: the desktop stops at that many names and doesn't say so. */
  readonly left: readonly ("worktree" | "most" | "names" | "cut")[];
}

const KEEP = 300, LONGEST = 100_000, PIECE = 2000;
/** complete.py MAX_NAMES. */
const NAMES_THERE = 20_000;
const timer = globalThis as unknown as { setTimeout(f: () => void, ms: number): unknown };
const no = (why: Why): { ok: false; why: Why } => ({ ok: false, why });
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isFolder = (x: unknown): x is string => typeof x === "string" && /^(?:\/[^/\0]+)+$/.test(x) && !/\/\.\.?(?:\/|$)/.test(x);
const texts = (x: unknown): x is string[] => Array.isArray(x) && x.every((y) => typeof y === "string");
/** A name of one thing, and a path that stays under its folder. */
const isName = (s: string): boolean => plain(s, 255) && !s.includes("/") && s !== "." && s !== "..";
const isInside = (s: string): boolean => plain(s, 1000) && !/^[~/]|(?:^|\/)\.{0,2}(?:\/|$)/.test(s);
/** An id in a list, JSON text in the chat's own row; "" for this machine. */
function runsElsewhere(node: unknown): boolean {
  if (node === undefined || node === null || node === "") return false;
  if (typeof node !== "string" || !node.startsWith("{")) return true;
  try { const n: unknown = JSON.parse(node); return !isObject(n) || !!n.id; } catch { return true; }
}

interface Tree { path: string; branch: string; detached: boolean; is_main: boolean; rel: string | null }
const isTree = (x: unknown): x is Tree => isObject(x) && isFolder(x.path) && typeof x.branch === "string" && typeof x.detached === "boolean" && typeof x.is_main === "boolean" && (x.rel === null || typeof x.rel === "string");
/** The first KEEP that start with it, then those that hold it. Null: something in the list isn't what it should be. */
async function sift<T>(list: readonly unknown[], read: (x: unknown) => { item: T; name: string } | "skip" | null, q: string): Promise<{ items: T[]; most: boolean } | null> {
  const starts: T[] = [], holds: T[] = [];
  let most = false;
  for (let i = 0; i < list.length; i++) {
    if (i && i % PIECE === 0) await new Promise<void>((done) => { timer.setTimeout(done, 0); });
    const x = read(list[i]);
    if (x === null) return null;
    if (x === "skip") continue;
    const at = x.name.toLowerCase().indexOf(q);
    if (at < 0) continue;
    const to = at === 0 ? starts : holds;
    if (to.length < KEEP) to.push(x.item); else most = true;
  }
  return { items: [...starts, ...holds].slice(0, KEEP), most: most || starts.length + holds.length > KEEP };
}
/** The chat's checkout. `branch` null: the project's own one, which is asked for by naming none. */
interface Place { folder: string; branch: string | null }

export interface ComposerSuggestions {
  /** For one press. `word` stays on the phone: it only says what of the answer to keep. */
  look(gate: Gate, ask: Ask, word: string): Promise<Got<Found>>;
  /** The app left the screen: an answer still under way is dropped. */
  pause(): void;
  /** After "Forget this desktop", a new pairing or another access; null for every desktop. */
  forget(nodeId: string | null): void;
}

export function createComposerSuggestions({ link }: { link: Pick<NodeLink, "request"> }): ComposerSuggestions {
  const ages = new Map<string, number>();
  let away = 0, all = 0;
  const ageOf = (nodeId: string) => `${ages.get(nodeId) ?? 0}/${all}/${away}`;

  async function get(nodeId: string, path: string): Promise<Got<Record<string, unknown>>> {
    let got;
    try {
      got = await link.request({ nodeId, method: "GET", path });
    } catch (e) {                                  // its words can hold an address: only the code is used
      const code = linkCode(e);
      return no(code === "wrong_machine" || code === "not_paired" || code === "address" ? code : "offline");
    }
    if (got.status === 200) return isObject(got.body) ? { ok: true, value: got.body } : no("unread");
    if (got.status === 401) return no(isObject(got.body) && got.body.why === "unpaired" ? "removed" : "refused");
    return no(got.status === 403 ? "level" : got.status === 404 ? "old" : "unread");
  }

  /** The chat works where the gate says, and nowhere else. */
  async function row({ nodeId, chatId, project, folder }: Gate): Promise<Why | null> {
    const page = await get(nodeId, `/node/api/sessions/${encodeURIComponent(chatId)}?cursor=${PAST_ALL}&tail=1`);
    if (!page.ok) return page.why === "old" ? "unread" : page.why;
    const r = page.value.session;
    if (!isObject(r) || r.id !== chatId || typeof r.project !== "string") return "unread";
    if (r.mirror || runsElsewhere(r.node)) return "other_machine";
    if (!ownChat(r)) return "origin";
    if (!isFolder(r.cwd)) return "no_folder";
    if (r.project !== project || r.cwd !== folder) return "moved";
    return r.work_cwd && r.work_cwd !== r.cwd ? "two" : null;
  }

  async function placeOf(g: Gate): Promise<Got<Place>> {
    const [who, off] = await Promise.all([get(g.nodeId, "/node/info"), row(g)]);
    if (!who.ok) return who;
    if (who.value.id !== g.nodeId) return no("wrong_machine");
    if (who.value.level !== g.level) return no("level");
    if (off) return no(off);
    const list = await get(g.nodeId, `/node/api/git/worktrees?project=${encodeURIComponent(g.project)}`);
    if (!list.ok) return list;
    const trees: unknown = list.value.worktrees;
    if (!Array.isArray(trees) || !trees.every(isTree)) return no("unread");
    if (!trees.length) return no("no_list");
    const mine = trees.filter((t) => t.path === g.folder), t = mine[0];
    if (!t) return no("gone");
    if (mine.length > 1) return no("unread");
    if (t.rel === null) return no("shut");
    if (t.is_main) return { ok: true, value: { folder: t.path, branch: null } };
    return t.detached || !t.branch ? no("detached") : { ok: true, value: { folder: t.path, branch: t.branch } };
  }

  async function tree(g: Gate, p: Place, more: string): Promise<Got<Record<string, unknown>>> {
    const got = await get(g.nodeId, `/node/api/files/tree?project=${encodeURIComponent(g.project)}${p.branch === null ? "" : `&branch=${encodeURIComponent(p.branch)}`}&${more}`);
    if (!got.ok) return got;
    return typeof got.value.root !== "string" ? no("unread") : got.value.root === p.folder ? got : no("wrong_folder");
  }

  async function run(g: Gate, ask: Ask, word: string): Promise<Got<Found>> {
    const at = await placeOf(g), found = { ask, key: g.key, commands: [], entries: [], files: [], names: [], left: [] }, q = word.toLowerCase();
    if (ask.k === "commands") {
      // Without a checkout to name, or in a worktree, what is the project's own can't be told from another one's.
      const apart = at.ok ? at.value.branch !== null : ["no_list", "detached", "gone", "shut", "two"].includes(at.why);
      if (!at.ok && !apart) return at;
      const got = await get(g.nodeId, `/node/api/commands?project=${encodeURIComponent(g.project)}`);
      if (!got.ok) return got;
      if (!Array.isArray(got.value.commands)) return no("unread");
      if (got.value.commands.length > LONGEST) return no("big");
      const commands: Command[] = [];
      let most = false;
      for (const c of got.value.commands as unknown[]) {
        if (!isObject(c) || !plain(c.name, 80) || /[\s/]/.test(c.name)) continue;
        // `/goal` isn't the agent's. The dashboard acts on it itself before anything is sent; from here it would go out as plain words.
        if (c.name === "goal" && c.scope === "builtin") continue;
        if (apart && c.scope !== "user" && c.scope !== "builtin") continue;
        if (!c.name.toLowerCase().includes(q)) continue;
        if (commands.length >= KEEP) { most = true; break; }
        commands.push({ name: c.name, about: plain(c.description) ? c.description : "", scope: String(c.scope) });
      }
      return { ok: true, value: { ...found, commands, left: [...(apart ? ["worktree" as const] : []), ...(most ? ["most" as const] : [])] } };
    }
    if (!at.ok) return at;
    const p = at.value;
    if (ask.k === "folder") {
      const got = await tree(g, p, `dir=${encodeURIComponent(ask.dir || "/")}`);
      if (!got.ok) return got;
      const { dirs, leaves, ignored } = got.value;
      if ([dirs, leaves, ignored].some((x) => Array.isArray(x) && x.length > LONGEST)) return no("big");
      if (got.value.dir !== ask.dir) return no("wrong_folder");
      if (!texts(dirs) || !texts(leaves) || !texts(ignored)) return no("unread");
      const typed = pathOf(word), stem = typed && typeof typed === "object" ? typed.stem.toLowerCase() : "", base = ask.dir ? `${ask.dir}/` : "", off = new Set(ignored), under = ignored.filter((i) => i.endsWith("/"));
      if (under.some((i) => base.startsWith(i))) return { ok: true, value: found };
      // As on the desktop: what git ignores isn't offered, and a hidden name only once its dot is typed.
      const all = [...dirs.map((name) => ({ name, folder: true })), ...leaves.map((name) => ({ name, folder: false }))]
        .filter((e) => isName(e.name) && e.name.toLowerCase().startsWith(stem) && (stem.startsWith(".") || !e.name.startsWith(".")) && !off.has(base + e.name) && !off.has(`${base}${e.name}/`));
      return { ok: true, value: { ...found, entries: all.slice(0, KEEP), left: all.length > KEEP ? ["most"] : [] } };
    }
    const [list, code] = await Promise.all([tree(g, p, "ignored=0"), p.branch === null ? get(g.nodeId, `/node/api/complete/symbols?project=${encodeURIComponent(g.project)}`) : null]);
    if (!list.ok) return list;
    // By the file's own name, as the desktop does for a word without a slash.
    const all: unknown = list.value.files, rows: unknown = code?.ok ? code.value.symbols : null;
    if (!Array.isArray(all)) return no("unread");
    if (all.length > LONGEST) return no("big");
    const files = await sift(all, (f) => (typeof f !== "string" ? null : isInside(f) ? { item: f, name: f.slice(f.lastIndexOf("/") + 1) } : "skip"), q);
    if (!files) return no("unread");
    const readable = Array.isArray(rows) && rows.length <= LONGEST ? rows as unknown[] : null;
    const names = await sift(readable ?? [], (s) => (isObject(s) && plain(s.name, 200) ? { item: { name: s.name, file: typeof s.file === "string" && isInside(s.file) ? s.file : "" }, name: s.name } : "skip"), q);
    const left = [...(p.branch !== null ? ["worktree" as const] : !readable ? ["names" as const] : readable.length >= NAMES_THERE ? ["cut" as const] : []), ...(files.most || names?.most ? ["most" as const] : [])];
    return { ok: true, value: { ...found, files: files.items, names: names?.items ?? [], left } };
  }

  return {
    async look(gate, ask, word) {
      if (!gate.online) return no("offline");
      if (gate.level !== "admin" && (ask.k === "commands" || gate.level !== "work")) return no("level");
      if (ask.k === "commands" && !onClaude(gate)) return no("agent");
      if (!gate.folder) return no("no_folder");
      // Asked by another caller than askFor, a folder must still be one inside the checkout, and a word like it.
      if (ask.k === "folder") { const at = pathOf(ask.head), typed = pathOf(word); if (!at || typeof at !== "object" || at.dir !== ask.dir || !typed || typeof typed !== "object" || typed.head !== ask.head) return no("odd"); }
      const age = ageOf(gate.nodeId), got = await run(gate, ask, word);
      if (age !== ageOf(gate.nodeId)) return no("late");
      if (!got.ok) return got;
      // The answer is of the folder the chat had. It may have gone elsewhere while that was read.
      const off = await row(gate);
      return age !== ageOf(gate.nodeId) ? no("late") : off && !(off === "two" && ask.k === "commands") ? no(off) : got;
    },
    pause() { away++; },
    forget(nodeId) { if (nodeId === null) all++; else ages.set(nodeId, (ages.get(nodeId) ?? 0) + 1); },
  };
}
