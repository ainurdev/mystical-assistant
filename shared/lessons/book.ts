/**
 * Where a chat's lessons are, for one open panel at a time.
 *
 * Nothing here asks a desktop for anything by itself, and nothing is stored or logged. One press asks once. What it found goes when
 * a person puts it away, when the panel closes, when the app is left, and when access or the pairing ends, and a reply still
 * on its way is dropped. No other desktop is ever asked instead.
 */
import type { NodeLink } from "../node/index.ts";
import { findPlace, type LessonsProblem, type Place } from "./client.ts";

export interface LessonsView { place: Place | null; looking: boolean; problem: LessonsProblem | null }
export interface LessonsDesk {
  get(): LessonsView;
  subscribe(changed: () => void): () => void;
  /** Only for a press. */
  find(): Promise<void>;
  putAway(): void;
  /** For good: nothing pressed or answered later brings it back. */
  close(): void;
}
export interface LessonsBook {
  open(nodeId: string, chatId: string): LessonsDesk;
  /** The app left the screen. */
  suspend(): void;
  /** Unpaired, paired anew, cleared, or another machine at its address. Null: every desktop. */
  forget(nodeId: string | null): void;
}

const EMPTY: LessonsView = { place: null, looking: false, problem: null };

export function createLessons(link: NodeLink): LessonsBook {
  const desks = new Map<LessonsDesk, string>();
  const endAll = (nodeId: string | null) => { for (const [d, at] of [...desks]) if (nodeId === null || at === nodeId) d.putAway(); };
  return {
    open(nodeId, chatId) {
      const heard = new Set<() => void>();
      let v = EMPTY, closed = false, turn = 0;
      const put = (next: LessonsView) => { v = next; for (const f of [...heard]) f(); };
      const desk: LessonsDesk = {
        get: () => v,
        subscribe(f) { heard.add(f); return () => { heard.delete(f); }; },
        async find() {
          if (closed || v.looking) return;
          const mine = ++turn, here = () => mine === turn;
          put({ ...EMPTY, looking: true });
          const got = await findPlace(link, nodeId, chatId, here);
          if (!here()) return;
          // Lost access or another machine is so for every panel of that desktop.
          if (!got.ok && got.problem.kind !== "unreachable" && got.problem.kind !== "desktop") endAll(nodeId);
          put(got.ok ? { ...EMPTY, place: got.value } : { ...EMPTY, problem: got.problem });
        },
        putAway() { turn++; if (v !== EMPTY) put(EMPTY); },
        close() { closed = true; desk.putAway(); desks.delete(desk); heard.clear(); },
      };
      desks.set(desk, nodeId);
      return desk;
    },
    suspend() { endAll(null); },
    forget: endAll,
  };
}
