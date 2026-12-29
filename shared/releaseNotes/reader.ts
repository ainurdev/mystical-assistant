/**
 * One desktop's release notes, for as long as this phone may show them. In memory only.
 *
 * It sends one thing, `GET changelog`, and only when `read` is called. At 89bc66d1 that route selects
 * the rows and works out the checkout's folder name: no Git, no network, no model, and no notice is
 * marked read. Left alone on purpose:
 *   - `GET update` has the version too, but can start a model's summary and rewrite the waiting row.
 *   - `GET changelog/media/*` has the pictures. The page says that there is one.
 *   - `POST notices` marks read, for everybody at that desktop.
 *
 * There is no retry and no reading again by itself. An answer counts only for the question asked last:
 * leaving the app or `close` ends the one on its way.
 */
import { problemOf, type NodeLink, type Problem, type RefusalWhy } from "../node/index.ts";
import { isObject, readNotes, type Notes } from "./notes.ts";

export type NotesProblem = Problem
  /** That desktop has no notes this app can ask for. */
  | { kind: "unavailable"; message: string }
  /** The app left the screen before the answer came. */
  | { kind: "left"; message: string };

export interface Shown {
  /** Null: never read, or not this phone's to see any more. */
  notes: Notes | null;
  /** When `notes` was read, ms. */
  at: number;
  /** Why the last read failed. With notes, they are the ones from before. */
  problem: NotesProblem | null;
  loading: boolean;
}
export interface NotesReader {
  subscribe(f: () => void): () => void;
  /** The same object until something changes. */
  get(): Shown;
  /** One request. Nothing while one is on its way. */
  read(): Promise<void>;
  /** The app went to the background. What was read stays, with its time. */
  leave(): void;
  /** The page is gone, access was lowered, or another machine answers there: nothing stays, no late answer
   *  brings it back, and nothing leaves through this reader any more. What comes after takes a new one. */
  close(): void;
}

const NOTHING: Shown = { notes: null, at: 0, problem: null, loading: false };
/** After these, what was read before isn't this phone's to show. */
const LOCKED: ReadonlySet<string> = new Set(["access", "refused", "not_paired", "wrong_machine"]);

export function createNotesReader(link: NodeLink, nodeId: string, now: () => number = Date.now): NotesReader {
  const subs = new Set<() => void>();
  let shown = NOTHING, turn = 0, closed = false;
  const set = (s: Shown): void => { shown = s; for (const f of [...subs]) f(); };

  async function ask(): Promise<Notes | NotesProblem> {
    let got;
    try { got = await link.request({ nodeId, method: "GET", path: "/node/api/changelog" }); } catch (e) { return problemOf(e, false); }
    const message = `HTTP ${got.status}`;
    if (got.status === 200) return readNotes(got.body, now() / 1000) ?? { kind: "desktop", message: "an answer this app can't read" };
    if (got.status === 401) {
      const why = isObject(got.body) ? got.body.why : null;
      return { kind: "refused", why: (["unpaired", "network", "clock"] as RefusalWhy[]).find((w) => w === why) ?? "signature", message };
    }
    if (got.status === 403) return { kind: "access", message };
    if (got.status === 404) return { kind: "unavailable", message };
    return { kind: "desktop", message };
  }

  return {
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
    get: () => shown,
    async read() {
      if (shown.loading || closed) return;
      const mine = ++turn;
      set({ ...shown, loading: true });
      const got = await ask();
      if (mine !== turn) return;
      if (!("kind" in got)) return set({ notes: got, at: now(), problem: null, loading: false });
      set(LOCKED.has(got.kind) ? { ...NOTHING, problem: got } : { ...shown, problem: got, loading: false });
    },
    leave() {
      if (!shown.loading) return;
      turn++;
      set({ ...shown, loading: false, problem: { kind: "left", message: "" } });
    },
    close() { closed = true; turn++; if (shown !== NOTHING) set(NOTHING); },
  };
}
