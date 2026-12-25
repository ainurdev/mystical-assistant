/**
 * Reads today's file at a report's place, when a person chose that very file.
 *
 * It is never "the report". Nothing on record says which project or folder a report was shown in, so
 * for a chat that was ever moved the file at its path can be another one, with the same name and size.
 * No check here can rule that out. What can be settled is which file is read *now*, so that is what a
 * person agrees to: a Choice names the desktop, project, checkout and path before anything is asked.
 *
 * At 89bc66d1 `GET chat-report` (multi_api.get) is admin only, Experimental only, and answers {text} of
 * a text file under the project's main checkout: up to 400,000 characters, without a word on whether
 * that was all, which version it is or whose. Asked by `session` it takes the project the chat is in at
 * that moment. Asked by `project` it takes the one that is named. So it is asked by the project in the
 * Choice: a chat that moves between a check and the read can't turn it into another project's file.
 *
 *  1. Before: the chat's own row and the turn the report is in, as the desktop has them now. The same
 *     chat, project and folder, its turns on that desktop, the same event, and admin still.
 *  2. The file, only if all of that is as the Choice says.
 *  3. After: the same again. On any difference the text is thrown away.
 *
 *  - Nothing reads by itself, tries again by itself, or is kept here. A Choice is good for one read.
 *  - The path is the one in the event, and the project the event's own chat's. There is no other way in.
 *  - Only a chat in its project's own folder. In a worktree the read would give the main checkout's file.
 *  - A place is shut until `allow` opens it with what the desktop said. When that changes, the app
 *    goes to the background or the pairing ends, a Choice is void and an answer on its way thrown away.
 */
import { linkCode, type Level, type NodeLink } from "../node/index.ts";
import { sealOf, type EventMark, type NoFile, type Place, type Shown } from "./record.ts";
import { line, MOST, reaches, sizeAgainst, tidy } from "./text.ts";

export interface Gate {
  file: true | "level" | "other_machine" | "checkout";
  /** The chat's project and folder, as the desktop said them last. */
  project: string;
  folder: string | null;
}
/** One file of one desktop, as it is named to a person before anything is asked. Made by `choice` only. */
export interface Choice {
  readonly nodeId: string; readonly chatId: string;
  readonly project: string;
  /** The one checkout a read can be bound to: the project's own folder, not a worktree. */
  readonly checkout: "main";
  readonly folder: string;
  /** Relative to that checkout. */
  readonly path: string;
}
export type Why = NoFile
  | "experimental" | "gone" | "removed"
  | "moved"        // the chat isn't where the choice says
  | "event"        // the desktop doesn't have this report in the chat as it was shown here
  | "unconfirmed"  // where the chat is, or its report, couldn't be read
  | "late"         // the app went away, or the access changed, before it came
  | "offline" | "wrong_machine" | "not_paired" | "address" | "refused" | "desktop";
export type FileNow =
  | { ok: true; text: string; cut: boolean; size: ReturnType<typeof sizeAgainst>["is"]; bytes: number; from: Choice }
  | { ok: false; why: Why };

const no = (why: Why): { ok: false; why: Why } => ({ ok: false, why });
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** The machine a chat's turns run on: a node's id in a list, JSON text in the chat's own row, "" or null for this one. */
function runsElsewhere(node: unknown): boolean {
  if (typeof node !== "string" || !node) return node !== undefined && node !== null && node !== "";
  if (!node.startsWith("{")) return true;
  try { return !!(JSON.parse(node) as { id?: unknown }).id; } catch { return true; }
}

/**
 * Whether a chat works in its project's own folder. That folder is the projects folder and the key, so it
 * ends in the key. A worktree that happens to end so too passes, and does no harm: what is read and what is
 * named is the project's main checkout either way.
 */
const inOwnFolder = (project: string, cwd: unknown, workCwd: unknown): cwd is string =>
  typeof cwd === "string" && !workCwd && /^(?:\/[^/]+)+$/.test(project) && !project.split("/").some((x) => x === ".." || x === ".") && line(project, 500) === project && cwd.startsWith("/") && cwd.endsWith(project);

/** From the open chat's Snapshot. Null until the desktop has said both who this phone is there and what the chat is. */
export function gateOf(o: { access: "unknown" | "drive" | "read" | "mirror" | "none"; level: Level | null | undefined; chat: { project: string; cwd?: string | null; work_cwd?: string | null; node?: string | null } | null }): Gate | null {
  if (!o.level || !o.chat || o.access === "unknown" || o.access === "none") return null;
  return {
    file: o.access === "mirror" || runsElsewhere(o.chat.node) ? "other_machine" : o.level !== "admin" ? "level" : inOwnFolder(o.chat.project, o.chat.cwd, o.chat.work_cwd) ? true : "checkout",
    project: o.chat.project, folder: o.chat.cwd ?? null,
  };
}
export const noFileHere = (s: Shown, gate: Gate | null): NoFile | null => (!gate ? "unread" : s.noFile ?? (gate.file === true ? null : gate.file));

export interface Reports {
  /** What the desktop said of this phone and the chat, or null when that isn't known (any more), and on leaving it. */
  allow(at: Place, gate: Gate | null): void;
  gate(at: Place): Gate | null;
  /** Moves when the gate of this chat changed: what was open before is of another picture. */
  mark(at: Place): number;
  /** Moves also when the app went away. A file read before it isn't to be shown any more. */
  fresh(at: Place): string;
  /** What a person would agree to, from what is known here. Asks nobody. Null when no file can be named. */
  choice(at: Place, s: Shown): Choice | null;
  /** For a person's yes to that very choice. Good once, and void when anything changed since. Never rejects. */
  read(c: Choice): Promise<FileNow>;
  /** The app left the screen. */
  pause(): void;
  /** After "Forget this desktop", a new pairing, or with null for every desktop. */
  forget(nodeId: string | null): void;
  subscribe(changed: () => void): () => void;
}

export function createReports({ link }: { link: Pick<NodeLink, "request"> }): Reports {
  const gates = new Map<string, { gate: Gate; mark: number }>(), choices = new WeakMap<Choice, { s: Shown; of: string }>(), flights = new WeakMap<Choice, Promise<FileNow>>(), subs = new Set<() => void>();
  let marks = 0, away = 0;
  const of = (at: Place) => `${at.nodeId}\n${at.chatId}`;
  const changed = () => { for (const f of [...subs]) f(); };
  const fresh = (at: Place) => `${gates.get(of(at))?.mark ?? 0}/${away}`;
  function forget(nodeId: string | null) {
    for (const k of [...gates.keys()]) if (nodeId === null || k.startsWith(`${nodeId}\n`)) gates.delete(k);
    changed();
  }

  async function ask(at: Place, path: string, late: () => boolean): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; why: Why }> {
    let got;
    try {
      got = await link.request({ nodeId: at.nodeId, method: "GET", path: `/node/api/${path}` });
    } catch (e) { // its words can hold an address: only the code is used
      const code = linkCode(e);
      return no(late() ? "late" : code === "wrong_machine" || code === "not_paired" || code === "address" ? code : "offline");
    }
    if (late()) return no("late");
    if (got.status === 200) return isObject(got.body) ? { ok: true, body: got.body } : no("desktop");
    if (got.status === 401) {
      if (!isObject(got.body) || got.body.why !== "unpaired") return no("refused");
      forget(at.nodeId);
      return no("removed");
    }
    return no(got.status === 403 ? "level" : got.status === 404 ? "gone" : got.status === 409 ? "experimental" : "desktop");
  }

  const placed = (c: Choice, s: unknown): Why | null => (!isObject(s) || s.id !== c.chatId || typeof s.project !== "string" ? "unconfirmed"
    : s.project !== c.project || s.cwd !== c.folder || !inOwnFolder(s.project, s.cwd, s.work_cwd) || !!s.mirror || String(s.origin ?? "").startsWith("mirror:") || runsElsewhere(s.node) ? "moved" : null);
  /** The chat and the event as the desktop has them now. Null: all as the choice says. */
  async function differs(c: Choice, ev: EventMark, late: () => boolean): Promise<Why | null> {
    const id = encodeURIComponent(c.chatId);
    // Only admin gets a brief, so an answer is also the access as it is now.
    const row = await ask(c, `session/brief?session=${id}`, late);
    if (!row.ok) return row.why === "gone" || row.why === "desktop" ? "unconfirmed" : row.why;
    const here = placed(c, row.body.session);
    if (here) return here;
    // The report's own turn, up to the report: shared/node pageAt. One that only came live is in the last turn.
    const page = await ask(c, `sessions/${id}?tail=1${ev.seq === null ? "" : `&before=${ev.seq + 1}`}`, late);
    if (!page.ok) return page.why === "gone" || page.why === "desktop" ? "unconfirmed" : page.why;
    const there = placed(c, page.body.session);
    if (there) return there;
    if (!Array.isArray(page.body.events)) return "unconfirmed";
    const same = page.body.events.filter((e) => isObject(e) && e.turn_id === ev.turn && (ev.seq === null || e.seq === ev.seq) && sealOf(e) === ev.seal);
    return same.length === 1 ? null : "event";
  }

  async function fly(c: Choice, s: Shown, of: string): Promise<FileNow> {
    const late = () => fresh(c) !== of;
    const before = await differs(c, s.mark!, late);
    if (before) return no(before);
    const got = await ask(c, `chat-report?project=${encodeURIComponent(c.project)}&path=${encodeURIComponent(c.path)}`, late);
    if (!got.ok) return got;
    const raw = got.body.text;
    if (typeof raw !== "string") return no("desktop");
    const after = await differs(c, s.mark!, late);
    if (after) return no(after);
    const { text, cut } = tidy(raw), whole = !cut && !reaches(raw, MOST), size = sizeAgainst(raw, whole ? s.bytes : null);
    return { ok: true, text, cut: !whole, size: size.is, bytes: size.bytes, from: c };
  }

  return {
    allow(at, gate) {
      const k = of(at), was = gates.get(k);
      if (JSON.stringify(was?.gate ?? null) === JSON.stringify(gate)) return;
      if (gate) gates.set(k, { gate, mark: ++marks }); else gates.delete(k);
      changed();
    },
    gate: (at) => gates.get(of(at))?.gate ?? null,
    mark: (at) => gates.get(of(at))?.mark ?? 0,
    fresh,
    choice(at, s) {
      const gate = gates.get(of(at))?.gate ?? null;
      if (noFileHere(s, gate) || !gate?.folder || !s.path || !s.mark) return null;
      const c: Choice = Object.freeze({ nodeId: at.nodeId, chatId: at.chatId, project: gate.project, checkout: "main", folder: gate.folder, path: s.path });
      choices.set(c, { s, of: fresh(at) });
      return c;
    },
    async read(c) {
      // A second press while the first is under way is the same read.
      const going = flights.get(c);
      if (going) return going;
      const made = choices.get(c);
      if (!made || !choices.delete(c) || made.of !== fresh(c)) return no("late");
      const f = fly(c, made.s, made.of).finally(() => flights.delete(c));
      flights.set(c, f);
      return f;
    },
    pause() { away++; changed(); },
    forget,
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
  };
}
