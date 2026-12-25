/**
 * Reads the file behind a report from its own desktop, when a person asked for that one.
 *
 * `GET chat-report?session&path` at 89bc66d1 (multi_api.get): admin only, Experimental only, a text
 * file under the project's main checkout. It answers {text}, up to 400,000 characters, without a word
 * on whether that was all, which version it is or when it changed. So what comes back is "the file as
 * it is now" and never "the report", and these hold:
 *
 *  - One press is one read. Nothing reads by itself, tries again by itself, or is kept here.
 *  - The path is the one in the event, and the chat is that event's own. There is no other way in.
 *  - The desktop looks the path up in the project the chat is in *now*, and a chat can be moved. So
 *    after the text came the chat is asked for (`GET session/brief`), and unless it is still where the
 *    phone knew it to be, the text is thrown away. It can't tell a chat that moved before it was
 *    opened here; then only the size can hint at another file.
 *  - A place is shut until `allow` opens it with what the desktop said. When that changes, the app
 *    goes to the background or the pairing ends, an answer still on its way is thrown away.
 */
import { linkCode, type Level, type NodeLink } from "../node/index.ts";
import type { NoFile, Place, Shown } from "./record.ts";
import { MOST, reaches, sizeAgainst, tidy } from "./text.ts";

export interface Gate {
  file: true | "level" | "other_machine";
  /** The chat's project and folder, as the desktop said them last. */
  project: string;
  folder: string | null;
}
export type Why = NoFile
  | "experimental" | "gone" | "removed"
  | "moved"        // the chat is elsewhere now, so whose file this is isn't known
  | "unconfirmed"  // where the chat is couldn't be read afterwards
  | "late"         // the app went away, or the access changed, before it came
  | "offline" | "wrong_machine" | "not_paired" | "address" | "refused" | "desktop";
export type FileNow =
  | { ok: true; text: string; cut: boolean; size: ReturnType<typeof sizeAgainst>["is"]; bytes: number; project: string }
  | { ok: false; why: Why };

const no = (why: Why): { ok: false; why: Why } => ({ ok: false, why });
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** The machine a chat's turns run on: a node's id in a list, JSON text in the chat's own row, "" or null for this one. */
function runsElsewhere(node: unknown): boolean {
  if (typeof node !== "string" || !node) return node !== undefined && node !== null && node !== "";
  if (!node.startsWith("{")) return true;
  try { return !!(JSON.parse(node) as { id?: unknown }).id; } catch { return true; }
}

/** From the open chat's Snapshot. Null until the desktop has said both who this phone is there and what the chat is. */
export function gateOf(o: { access: "unknown" | "drive" | "read" | "mirror" | "none"; level: Level | null | undefined; chat: { project: string; cwd?: string | null; node?: string | null } | null }): Gate | null {
  if (!o.level || !o.chat || o.access === "unknown" || o.access === "none") return null;
  return {
    file: o.access === "mirror" || runsElsewhere(o.chat.node) ? "other_machine" : o.level === "admin" ? true : "level",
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
  /** For a press only. Never rejects. */
  read(at: Place, s: Shown): Promise<FileNow>;
  /** The app left the screen. */
  pause(): void;
  /** After "Forget this desktop", a new pairing, or with null for every desktop. */
  forget(nodeId: string | null): void;
  subscribe(changed: () => void): () => void;
}

export function createReports({ link }: { link: Pick<NodeLink, "request"> }): Reports {
  const gates = new Map<string, { gate: Gate; mark: number }>(), flights = new Map<string, Promise<FileNow>>(), subs = new Set<() => void>();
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

  async function fly(at: Place, s: Shown, gate: Gate): Promise<FileNow> {
    const then = fresh(at), late = () => fresh(at) !== then, chat = encodeURIComponent(at.chatId);
    const got = await ask(at, `chat-report?session=${chat}&path=${encodeURIComponent(s.path!)}`, late);
    if (!got.ok) return got;
    const raw = got.body.text;
    if (typeof raw !== "string") return no("desktop");
    const is = await ask(at, `session/brief?session=${chat}`, late);
    if (!is.ok) return is.why === "late" || is.why === "removed" ? is : no("unconfirmed");
    const now = is.body.session;
    if (!isObject(now) || now.id !== at.chatId || typeof now.project !== "string") return no("unconfirmed");
    if (now.project !== gate.project || (gate.folder !== null && now.cwd !== gate.folder) || !!now.mirror || runsElsewhere(now.node)) return no("moved");
    const { text, cut } = tidy(raw), whole = !cut && !reaches(raw, MOST), size = sizeAgainst(raw, whole ? s.bytes : null);
    return { ok: true, text, cut: !whole, size: size.is, bytes: size.bytes, project: gate.project };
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
    async read(at, s) {
      const gate = gates.get(of(at))?.gate ?? null, why = noFileHere(s, gate);
      if (why || !gate || !s.path) return no(why ?? "no_path");
      // A second press while the first is under way is the same read.
      const k = [of(at), s.key, s.path, fresh(at)].join("\n");
      let f = flights.get(k);
      if (!f) flights.set(k, f = fly({ ...at }, s, gate).finally(() => flights.delete(k)));
      return f;
    },
    pause() { away++; changed(); },
    forget,
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
  };
}
