/**
 * Which file a name in an answer would open, settled for a person to look at and handed to the
 * Files panel (#72, shared/files) as one exact target. No file and no folder is read here.
 *
 * The words come from an agent, so they are never what decides. They say a path, and that is all: the
 * desktop, project, checkout and branch come from the desktop's own row of the chat and its own list
 * of worktrees, both read after a press.
 *
 * Why not `POST chat/file-refs`, which the dashboard asks (bridge/chat_files.py at 89bc66d1)? It
 * needs admin. It answers with paths and never with what is in a file, but when the chat's folder doesn't have
 * the file it goes on in the project's main checkout, then with the one file there whose path ends like that. For
 * a chat in a worktree the path can be another branch's file, with nothing that says so. (A whole path in
 * another project does come back marked, as `elsewhere`.) `files/read` does give contents, and for
 * a branch without a worktree those of the main checkout, unsaid. That is why #72 holds each read to a place.
 *
 *  1. `look`, on a press: this phone's access, the chat's row, the project's worktrees. The answer names
 *     every checkout the words can mean. That is one, or two when the agent's shell moved on to another
 *     worktree (`work_cwd`): then a person picks, and nothing is picked for them.
 *  2. `target`, on the second press: all three again. Any difference and there is no target. What comes out is
 *     #72's FileTarget, which checks the checkout again right before and right after its read.
 *
 * What nobody can settle: an event doesn't say in which folder it was written. A chat that was moved
 * earlier looks like any other, so the person is told what is read now and not that it is the answer's file.
 *
 * Nothing is asked by itself or twice, and nothing is stored or logged.
 */
import { PAST_ALL } from "../node/helpers.ts";
import { linkCode, type Level, type NodeLink } from "../node/index.ts";
import type { Mention, Stop } from "./mention.ts";

export interface At { nodeId: string; chatId: string }
/** shared/files' Place, field by field. */
export interface Place { nodeId: string; project: string; path: string; branch: string | null; main: boolean }
/** shared/files' FileTarget, and the line, which its panel takes with contract/fileReferences/files-line.patch. */
export interface FileTarget { place: Place; path: string; line?: number }

/** What is on screen of the chat. The names in it can be pressed only with "yes". */
export interface Gate {
  files: "yes" | "level" | "other_machine" | "origin" | "no_folder";
  project: string;
  folder: string | null;
}
export type Why =
  | Stop
  | "outside"       // a whole path that isn't in the chat's checkout
  | "elsewhere"     // it is in another checkout of the project
  | "level" | "other_machine" | "origin"
  | "no_folder"     // the desktop names no folder for the chat
  | "gone"          // that folder is no worktree of the project now
  | "shut"          // that desktop lets no device work there
  | "detached"      // a worktree on no branch: its files can't be asked for
  | "no_list"       // no worktrees listed: no git, or git didn't answer
  | "moved"         // the chat isn't where this phone saw it
  | "changed"       // it isn't as it was shown a moment ago
  | "no_chat" | "late" | "unread"
  | "offline" | "wrong_machine" | "not_paired" | "address" | "refused" | "removed";
export type Got<T> = { ok: true; value: T } | { ok: false; why: Why };

/** One file of one checkout, as it is named to a person. */
export interface Choice {
  readonly place: Place;
  readonly path: string;
  /** Not the chat's own folder, but the worktree its agent's shell went to. */
  readonly moved: boolean;
}
export interface Found { readonly at: At; readonly mention: Mention; readonly choices: readonly Choice[] }

const no = (why: Why): { ok: false; why: Why } => ({ ok: false, why });
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isFolder = (x: unknown): x is string => typeof x === "string" && /^(?:\/[^/\0]+)+$/.test(x) && !/\/\.\.?(?:\/|$)/.test(x);

/** Who makes chats on a desktop itself (store.create_session at 89bc66d1; "bridge" is an editor's chat it took over). A copy ("mirror:…"), a team's, a hosted run's and one that isn't known here aren't among them. Nor is one with a run's details (`device`), whatever its origin says. */
const OWN = /^(?:dashboard|bridge|miniapp|telegram|bot|vscode|terminal|automation|butler|helper|work|ticket|ticket-merge|node:[\w-]+)$/;
/** The machine a chat's turns run on: an id in a list, JSON text in the chat's own row, "" or null for this one. */
function runsElsewhere(node: unknown): boolean {
  if (node === undefined || node === null || node === "") return false;
  if (typeof node !== "string" || !node.startsWith("{")) return true;
  try { const n: unknown = JSON.parse(node); return !isObject(n) || !!n.id; } catch { return true; }
}

/** From the open chat's Snapshot. Null until the desktop has said both who this phone is there and what the chat is. */
export function gateOf(o: { access: "unknown" | "drive" | "read" | "mirror" | "none"; level: Level | null | undefined; chat: { project: string; origin?: string | null; mirror?: unknown; node?: string | null; cwd?: string | null; device?: unknown } | null }): Gate | null {
  if (!o.level || !o.chat || o.access === "unknown" || o.access === "none") return null;
  const { project, origin, mirror, node, cwd, device } = o.chat;
  return {
    files: o.level === "run" ? "level" : o.access === "mirror" || mirror || runsElsewhere(node) ? "other_machine" : device || !OWN.test(origin ?? "") ? "origin" : !isFolder(cwd) ? "no_folder" : "yes",
    project, folder: cwd ?? null,
  };
}

interface Tree { path: string; branch: string; detached: boolean; is_main: boolean; rel: string | null }
const isTree = (x: unknown): x is Tree => isObject(x) && isFolder(x.path) && typeof x.branch === "string" && typeof x.detached === "boolean" && typeof x.is_main === "boolean" && (x.rel === null || typeof x.rel === "string");

/** The path in this checkout, or why it isn't one. `all`: every checkout of the project, since one can lie inside another. */
export function pathIn(folder: string, all: readonly string[], m: Mention): { ok: true; path: string } | { ok: false; why: Why } {
  if (m.stop) return no(m.stop);
  const whole = m.path.startsWith("/") ? m.path : `${folder}/${m.path}`;
  const owner = all.filter((t) => whole.startsWith(`${t}/`)).sort((a, b) => b.length - a.length)[0];
  if (owner !== folder) return no(owner === undefined ? "outside" : "elsewhere");
  return { ok: true, path: whole.slice(folder.length + 1) };
}

export const samePlace = (a: Place, b: Place): boolean => a.nodeId === b.nodeId && a.project === b.project && a.path === b.path && a.branch === b.branch && a.main === b.main;

export interface FileReferences {
  /** For a person's press on one name. `seen`: the gate on screen then. */
  look(at: At, seen: Gate, mention: Mention): Promise<Got<Found>>;
  /** For a person's yes to one of the choices of this very `look`. Good once. */
  target(found: Found, choice: Choice): Promise<Got<FileTarget>>;
  /** The app left the screen: nothing that was looked up before counts any more. */
  pause(): void;
  /** After "Forget this desktop", a new pairing or another access; null for every desktop. */
  forget(nodeId: string | null): void;
}

export function createFileReferences({ link }: { link: Pick<NodeLink, "request"> }): FileReferences {
  const ages = new Map<string, number>(), made = new WeakMap<Found, { age: string; seen: Gate }>();
  let away = 0, all = 0;
  const ageOf = (nodeId: string) => `${ages.get(nodeId) ?? 0}/${all}/${away}`;

  async function ask(nodeId: string, path: string): Promise<Got<Record<string, unknown>>> {
    let got;
    try {
      got = await link.request({ nodeId, method: "GET", path });
    } catch (e) {                                  // its words can hold an address: only the code is used
      const code = linkCode(e);
      return no(code === "wrong_machine" || code === "not_paired" || code === "address" ? code : "offline");
    }
    if (got.status === 200) return isObject(got.body) ? { ok: true, value: got.body } : no("unread");
    if (got.status === 401) return no(isObject(got.body) && got.body.why === "unpaired" ? "removed" : "refused");
    return no(got.status === 403 ? "level" : "unread");
  }

  /** The checkouts this chat works in now, its own folder first, and every checkout of its project. */
  async function places({ nodeId, chatId }: At, seen: Gate): Promise<Got<{ places: Place[]; all: string[] }>> {
    const [who, page] = await Promise.all([
      ask(nodeId, "/node/info"),
      // The row and none of the events. The prompts' list does come along; there is no smaller answer at this access.
      ask(nodeId, `/node/api/sessions/${encodeURIComponent(chatId)}?cursor=${PAST_ALL}&tail=1`),
    ]);
    if (!who.ok) return who;
    if (who.value.id !== nodeId) return no("wrong_machine");
    if (who.value.level !== "work" && who.value.level !== "admin") return no(who.value.level === "run" ? "level" : "unread");
    if (!page.ok) return page.why === "unread" ? no("no_chat") : page;
    const row = page.value.session;
    if (!isObject(row) || row.id !== chatId || typeof row.project !== "string" || !row.project.startsWith("/")) return no("unread");
    if (row.mirror || (typeof row.origin === "string" && row.origin.startsWith("mirror:")) || runsElsewhere(row.node)) return no("other_machine");
    if (row.device || typeof row.origin !== "string" || !OWN.test(row.origin)) return no("origin");
    if (!isFolder(row.cwd)) return no("no_folder");
    if (row.project !== seen.project || row.cwd !== seen.folder) return no("moved");
    const { project, cwd } = row, went = row.work_cwd;
    if (went && !isFolder(went)) return no("unread");

    const list = await ask(nodeId, `/node/api/git/worktrees?project=${encodeURIComponent(project)}`);
    if (!list.ok) return list;
    const trees: unknown = list.value.worktrees;
    if (!Array.isArray(trees) || !trees.every(isTree)) return no("unread");
    if (!trees.length) return no("no_list");
    const out: Place[] = [];
    // One that is gone stops all of it: what is left would be a guess at the other, most often the main checkout.
    for (const folder of isFolder(went) && went !== cwd ? [cwd, went] : [cwd]) {
      const t = trees.filter((x) => x.path === folder), one = t[0];
      if (!one) return no("gone");
      if (t.length > 1) return no("unread");
      if (one.rel === null) return no("shut");
      const branch = one.detached || !one.branch ? null : one.branch;
      if (branch === null && !one.is_main) return no("detached");
      out.push({ nodeId, project, path: folder, branch, main: one.is_main });
    }
    return { ok: true, value: { places: out, all: trees.map((t) => t.path) } };
  }

  async function choices(at: At, seen: Gate, m: Mention): Promise<Got<Choice[]>> {
    const now = await places(at, seen);
    if (!now.ok) return now;
    const out: Choice[] = [];
    let why: Why = "outside";
    for (const [i, place] of now.value.places.entries()) {
      const p = pathIn(place.path, now.value.all, m);
      if (p.ok) out.push(Object.freeze({ place: Object.freeze(place), path: p.path, moved: i > 0 })); else if (!out.length) why = p.why;
    }
    return out.length ? { ok: true, value: out } : no(why);
  }

  return {
    async look(at, seen, mention) {
      if (mention.stop) return no(mention.stop);
      if (seen.files !== "yes") return no(seen.files);
      const age = ageOf(at.nodeId), got = await choices(at, seen, mention);
      if (age !== ageOf(at.nodeId)) return no("late");
      if (!got.ok) return got;
      const found: Found = Object.freeze({ at: Object.freeze({ nodeId: at.nodeId, chatId: at.chatId }), mention, choices: Object.freeze(got.value) });
      made.set(found, { age, seen });
      return { ok: true, value: found };
    },
    async target(found, choice) {
      const m = made.get(found), i = found.choices.indexOf(choice);
      if (!m || i < 0 || !made.delete(found) || m.age !== ageOf(found.at.nodeId)) return no("late");
      const got = await choices(found.at, m.seen, found.mention);
      if (m.age !== ageOf(found.at.nodeId)) return no("late");
      if (!got.ok) return got.why === "moved" ? no("changed") : got;
      // The other choice counts too: a person chose this one over exactly that one.
      const same = got.value.length === found.choices.length && got.value.every((c, n) => { const was = found.choices[n]!; return samePlace(c.place, was.place) && c.path === was.path; });
      if (!same) return no("changed");
      const { place, path } = choice, { line } = found.mention;
      return { ok: true, value: { place: { ...place }, path, ...(line === null ? {} : { line }) } };
    },
    pause() { away++; },
    forget(nodeId) { if (nodeId === null) all++; else ages.set(nodeId, (ages.get(nodeId) ?? 0) + 1); },
  };
}
