/**
 * What to call the chats a share leaves at a desktop, outside the Team shares page (shared/teamShares/words.ts names them there).
 *
 * Two kinds, both named by the first 60 characters of the title the share went under (89bc66d1, bridge/team.py):
 * the read only copy of what came (`_materialize`, origin "team:…"), and the person's own chat that CONTINUE HERE
 * makes of it (`adopt`, origin "dashboard"). When a job's chat was sent and came back, those are the job's prompt.
 *
 * What tells: a copy's row has the share's thread in `team.meta`, a hash of the id of the chat that began it. So one that
 * goes back to a chat this very desktop lists is known by that chat: a job's, an ordinary one, or not said yet. A
 * continued chat's row has no such field, but its turns are the copy's, each with the time it began (store.copy_turns). So
 * its newest prompt is older than the chat itself, and began at the very moment that the copy's did: a list says both
 * (`asked`, `created`). A prompt of its own ends that, and its page still has the older turns. But a duplicate of any chat
 * has such times too, and equal ones prove no origin: so they only hold a title back that could be a job's prompt, and
 * name no job. A job's name comes from an id alone: the thread of a received copy, or the desktop's own record of the
 * chat that goes on with a share, which a person reads with the shares. That record also overrules the times.
 * Ids, hashes and those times alone decide; no title, name or count does. A title that opens like a prompt is held back when nothing
 * tells where the chat began, and that says of itself no more than that the name isn't shown.
 *
 * In memory, for one desktop and one pairing. Nothing is asked for.
 */
import { sha256 } from "../projectAppearance/picture.ts";
import { jobChat } from "../rivendellJobs/wire.ts";
import type { Chat } from "./wire.ts";

type Row = Record<string, unknown>;
const isObject = (x: unknown): x is Row => typeof x === "object" && x !== null && !Array.isArray(x);

/**
 * A chat that is a job's only by the desktop's backfill has a title that opens like this (rivendell_jobs.py, and store.py
 * rivendell_without_job). It tells no job: it tells the titles that can be a prompt from those that can't be such a one.
 */
export const mayBePrompt = (title: unknown): boolean => typeof title === "string" && /^\s*you are /i.test(title);

/** How sure that is: "share", by the desktop's record of its id, or "times", only that it holds a copy's turns. Null: it goes by its own title. */
export const continuedBy = (c: object | null | undefined): "share" | "times" | null => (continuedName(c) === null ? null : (c as { name_by?: unknown }).name_by === "share" ? "share" : "times");
/** What this phone calls a chat of this person's that goes on with a share, or may. `withholdReceived` puts it on the row. Null: it goes by its own title. */
export const continuedName = (c: object | null | undefined): string | null => { const n = (c as { name_here?: unknown } | null | undefined)?.name_here; return typeof n === "string" && n ? n : null; };
/** team._thread_hash, as in shared/teamShares/book.ts threadOf, which this file can't import: that one stands on this folder. */
const threadOf = async (id: string): Promise<string> => (await sha256(Uint8Array.from(`team-thread:${id}`, (c) => c.charCodeAt(0)))).slice(0, 16);
const threadIn = (x: unknown): string | null => (typeof x === "string" && /^[0-9a-f]{16}$/.test(x) ? x : null);

export interface CopyNames {
  /** What a desktop's row says. */
  learn(nodeId: string, row: Row, theirs: boolean): void;
  /** Which chats go on with a share, by the desktop's own record of its shares: all that one reading of them names. */
  continued(nodeId: string, of: readonly { chat: string; thread: string }[]): void;
  /** When the turns on a chat's own page began. */
  turns(nodeId: string, row: Row, started: readonly unknown[]): void;
  /** What to call it instead of its title, or null. */
  name(nodeId: string, row: Row, theirs: boolean): Promise<{ name: string; by: "share" | "times" } | null>;
  forget(nodeId: string): void;
}

export function createCopyNames(): CopyNames {
  /** One desktop's. `own`: its ordinary chats; what a job's is called, null for none, undefined while no row said. */
  interface Known { own: Map<string, string | null | undefined>; came: Map<string, { thread: string | null; by: string; asked: number | null }>; went: Map<string, ReadonlySet<string>>; older: Map<string, readonly number[]> }
  const all = new Map<string, Known>(), hashes = new Map<string, string>();
  const of = (nodeId: string): Known => { let k = all.get(nodeId); if (!k) all.set(nodeId, k = { own: new Map(), came: new Map(), went: new Map(), older: new Map() }); return k; };
  const hash = async (id: string) => { const had = hashes.get(id) ?? await threadOf(id); hashes.set(id, had); return had; };
  /** The chat at this desktop that began a thread: null when none that is known here did. shortcut: an id is hashed once, one after the other. */
  async function root(k: Known, thread: string | null | undefined): Promise<{ job: string | null | undefined } | null> {
    if (thread) for (const [id, job] of [...k.own]) if (await hash(id) === thread) return { job };
    return null;
  }
  /** The newest prompt a row tells of: a history's row has it under another name, which is the chat's own time when it has no turns. */
  const askedIn = (row: Row): number | null => { const t = "asked" in row ? row.asked : Number(row.turn_count) > 0 ? row.last_activity : null; return typeof t === "number" && t > 0 ? t : null; };
  /** Prompts older than their chat came with a copy, of a share's chat or of any other (store.duplicate). What was seen of them stays while the chat is younger. */
  const older = (k: Known, row: Row, times: readonly unknown[]): void => {
    const { created } = row, id = String(row.id);
    if (row.origin !== "dashboard" || typeof created !== "number") return;
    const old = [...new Set([...(k.older.get(id) ?? []), ...times])].filter((t): t is number => typeof t === "number" && t > 0 && t < created);
    if (old.length) k.older.set(id, old); else k.older.delete(id);
  };
  /** The one thread whose copy ends with a prompt of the same moment. It is no proof of whose chat this is, so it is worked out anew each time and never kept. */
  function alike(k: Known, id: string): string | null {
    const old = k.older.get(id) ?? [], like = new Set([...k.came.values()].flatMap((c) => (c.thread && c.asked !== null && old.includes(c.asked) ? [c.thread] : []))), [one] = like;
    return one && like.size === 1 ? one : null;
  }
  return {
    learn(nodeId, row, theirs) {
      const id = String(row.id), k = of(nodeId);
      if (theirs) {
        let t = row.team;
        if (typeof t === "string") try { t = JSON.parse(t); } catch { t = null; }
        if (!isObject(t)) return;
        const by = isObject(t.from) && typeof t.from.name === "string" ? t.from.name.replace(/[\s\p{C}]+/gu, " ").trim().slice(0, 40) : "";
        k.came.set(id, { thread: isObject(t.meta) ? threadIn(t.meta.thread) : null, by, asked: askedIn(row) ?? k.came.get(id)?.asked ?? null });
        return;
      }
      const job = jobChat(row as unknown as Chat), had = k.own.get(id);
      // A history's row leaves the job out: what a whole one said stands.
      k.own.set(id, "job" in row ? job?.title ?? null : had ?? job?.title ?? had);
      older(k, row, [askedIn(row)]);
    },
    continued(nodeId, list) {
      const now = new Map<string, Set<string>>();
      for (const { chat, thread } of list) if (threadIn(thread)) now.set(chat, (now.get(chat) ?? new Set()).add(thread));
      // A later reading takes the place of an earlier one. One that it leaves out stays: it names only the newest chat of a thread.
      for (const [chat, threads] of now) of(nodeId).went.set(chat, threads);
    },
    turns(nodeId, row, started) { older(of(nodeId), row, started); },
    async name(nodeId, row, theirs) {
      const k = all.get(nodeId), id = String(row.id), end = `(id …${id.slice(-6)})`;
      if (theirs) {
        const came = k?.came.get(id), by = came?.by, from = k ? await root(k, came?.thread) : null;
        if (from) return from.job === null ? null : { name: `${from.job ?? "A chat of yours"}, sent back${by ? ` by ${by}` : ""} ${end}`, by: "share" };
        return mayBePrompt(row.title) ? { name: `${by ? `Chat from ${by}` : "A teammate's chat"}, name not shown ${end}`, by: "share" } : null;
      }
      if (!k || k.own.get(id)) return null;                                       // a job's has its name already
      /** Null: nothing is held back. */
      const held = async (thread: string): Promise<{ job: string | null | undefined } | null> => {
        if (await hash(id) === thread) return null;                               // it began that thread itself
        const from = await root(k, thread);
        return from ? (from.job === null ? null : from) : mayBePrompt(row.title) ? { job: undefined } : null;
      };
      const said = k.went.get(id);
      // The desktop's record names the chat by its id, so nothing else counts beside it.
      if (said) {
        const from = (await Promise.all([...said].map(held))).filter((x) => x !== null);
        return from.length ? { name: `${said.size === 1 && from[0]!.job ? `${from[0]!.job}, continued` : "A chat you continued, name not shown"} ${end}`, by: "share" } : null;
      }
      const like = alike(k, id);
      return like && await held(like) ? { name: `Chat with copied messages, name not shown ${end}`, by: "times" } : null;
    },
    forget(nodeId) { all.delete(nodeId); },
  };
}
