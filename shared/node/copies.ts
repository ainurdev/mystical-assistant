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
 * (`asked`, `created`). A prompt of its own ends that, and its page still has the older turns. The shares, once a person
 * has read them, name it by its id as well. Of a chat that got no turns ("New session from it") only they tell.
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

/** What this phone calls a chat of this person's that goes on with a share. `withholdReceived` puts it on the row. Null: it goes by its own title. */
export const continuedName = (c: object | null | undefined): string | null => { const n = (c as { name_here?: unknown } | null | undefined)?.name_here; return typeof n === "string" && n ? n : null; };
/** team._thread_hash, as in shared/teamShares/book.ts threadOf, which this file can't import: that one stands on this folder. */
const threadOf = async (id: string): Promise<string> => (await sha256(Uint8Array.from(`team-thread:${id}`, (c) => c.charCodeAt(0)))).slice(0, 16);
const threadIn = (x: unknown): string | null => (typeof x === "string" && /^[0-9a-f]{16}$/.test(x) ? x : null);

export interface CopyNames {
  /** What a desktop's row says. */
  learn(nodeId: string, row: Row, theirs: boolean): void;
  /** Which chats go on with a share, by the desktop's own record of its shares. */
  continued(nodeId: string, of: readonly { chat: string; thread: string }[]): void;
  /** When the turns on a chat's own page began. */
  turns(nodeId: string, row: Row, started: readonly unknown[]): void;
  /** What to call it instead of its title, or null. */
  name(nodeId: string, row: Row, theirs: boolean): Promise<string | null>;
  forget(nodeId: string): void;
}

export function createCopyNames(): CopyNames {
  /** One desktop's. `own`: its ordinary chats; what a job's is called, null for none, undefined while no row said. */
  interface Known { own: Map<string, string | null | undefined>; came: Map<string, { thread: string | null; by: string; asked: number | null }>; went: Map<string, string>; older: Map<string, readonly number[]> }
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
  /** Prompts older than their chat came with a copy. Only CONTINUE HERE and Duplicate make such a chat, and a duplicate of one goes on with the same share. */
  const older = (k: Known, row: Row, times: readonly unknown[]): void => {
    const { created } = row, old = row.origin === "dashboard" && typeof created === "number" ? times.filter((t): t is number => typeof t === "number" && t > 0 && t < created) : [];
    if (old.length) k.older.set(String(row.id), old);
  };
  /** The share it goes on with: as the shares said, else the one whose copy ends with a prompt of the same moment. Two threads at once tell nothing. */
  function threadOn(k: Known, id: string): string | null {
    const said = k.went.get(id), old = k.older.get(id);
    if (said || !old) return said ?? null;
    const like = new Set([...k.came.values()].flatMap((c) => (c.thread && c.asked !== null && old.includes(c.asked) ? [c.thread] : []))), [one] = like;
    if (!one || like.size > 1) return null;
    k.went.set(id, one);
    return one;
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
    continued(nodeId, list) { for (const { chat, thread } of list) if (threadIn(thread)) of(nodeId).went.set(chat, thread); },
    turns(nodeId, row, started) { older(of(nodeId), row, started); },
    async name(nodeId, row, theirs) {
      const k = all.get(nodeId), id = String(row.id), end = `(id …${id.slice(-6)})`;
      if (theirs) {
        const came = k?.came.get(id), by = came?.by, from = k ? await root(k, came?.thread) : null;
        if (from) return from.job === null ? null : `${from.job ?? "A chat of yours"}, sent back${by ? ` by ${by}` : ""} ${end}`;
        return mayBePrompt(row.title) ? `${by ? `Chat from ${by}` : "A teammate's chat"}, name not shown ${end}` : null;
      }
      const thread = k && threadOn(k, id);
      // The chat that began the thread is itself, and a job's has its name already.
      if (!k || !thread || k.own.get(id) || await hash(id) === thread) return null;
      const from = await root(k, thread);
      return from?.job ? `${from.job}, continued ${end}` : from ? (from.job === null ? null : `A chat you continued, name not shown ${end}`) : mayBePrompt(row.title) ? `A chat you continued, name not shown ${end}` : null;
    },
    forget(nodeId) { all.delete(nodeId); },
  };
}
