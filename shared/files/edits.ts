/**
 * Texts being edited on this phone, kept outside the screens.
 *
 * An edit belongs to one file in one place, and starts from one version of it. It lives here and
 * not in a screen, so closing the panel, opening another chat or a save still on its way loses
 * neither the words nor what is known about them. In memory only: when the app ends they are gone.
 *
 * phase
 *   editing   type, and save
 *   saving    one save is on its way
 *   unsure    it left and nobody knows whether it was done. The only way on is `check`, which reads
 *   conflict  the file there isn't what this started from. A person picks: `keepMine` puts the
 *             words on top of the newer version, still unsaved, and `takeTheirs` drops them
 *   stranded  the place or the file is gone or changed. The words stay to be read and copied
 *
 * Nothing here saves by itself, saves twice for one tap, or carries words to another place.
 */
import { readOnly, type FilesClient, type FilesProblem, type Place, type TextFile } from "./client.ts";
import { sayFilesProblem, sayReadOnly } from "./words.ts";

export type Phase = "editing" | "saving" | "unsure" | "conflict" | "stranded";
export interface EditState {
  /** What the words started from. */
  file: TextFile;
  /** In the text field: "\n" for every line end. */
  text: string;
  phase: Phase;
  /** Reading the file again. */
  checking: boolean;
  said: { tone: "quiet" | "care" | "bad"; text: string } | null;
  /** In a conflict: the file as it is there. */
  theirs: TextFile | null;
}
export interface Edit {
  readonly key: string;
  readonly place: Place;
  readonly path: string;
  get(): EditState;
  dirty(): boolean;
  subscribe(fn: () => void): () => void;
  /** Ignored unless editing. */
  type(text: string): void;
  /** After the person saw what goes where. */
  save(sure: { confirmed: true }): Promise<void>;
  /** Reads the file and works out where this stands. Writes nothing. */
  check(): Promise<void>;
  keepMine(): void;
  takeTheirs(): void;
}
export interface Edits {
  /** The edit of this file as it was just read: the one that is open, else a new one. */
  open(client: FilesClient, desktop: string, file: TextFile): Edit;
  find(place: Place, path: string): Edit | null;
  /** Those with unsaved words, in any checkout of the project. */
  unsaved(nodeId: string, project: string): readonly Edit[];
  /** The words go. */
  drop(edit: Edit): void;
  /** For a desktop that is no longer paired. */
  forget(nodeId: string): void;
  /** Every unsaved one: for a word before the app is left. */
  count(): number;
  subscribe(fn: () => void): () => void;
}

const keyOf = (p: Place, path: string): string => JSON.stringify([p.nodeId, p.project, p.path, p.branch, path]);
const BOM = "﻿";
/** Text for the field and back. `readOnly` keeps files with mixed line ends out. */
export const toField = (text: string): string => text.replace(/^﻿/, "").replace(/\r\n/g, "\n");
export const fromField = (field: string, was: string): string => {
  const lf = field.replace(/\r\n?/g, "\n");
  return (was.startsWith(BOM) ? BOM : "") + (was.includes("\r\n") ? lf.replace(/\n/g, "\r\n") : lf);
};

export function createEdits(): Edits {
  const all = new Map<string, Edit>(), heard = new Set<() => void>();
  const tell = (set: Set<() => void>) => { for (const fn of [...set]) fn(); };

  function make(client: FilesClient, desktop: string, first: TextFile): Edit {
    let st: EditState = { file: first, text: toField(first.text), phase: "editing", checking: false, said: null, theirs: null };
    const mine = new Set<() => void>(), { place, path } = first;
    const put = (part: Partial<EditState>) => { st = { ...st, ...part }; tell(mine); tell(heard); };
    const bytes = () => fromField(st.text, st.file.text);
    const dirty = () => bytes() !== st.file.text || st.phase === "saving" || st.phase === "unsure";
    const saved = (file: TextFile, text: string) => put({ file, text: toField(file.text), phase: "editing", theirs: null, said: { tone: "quiet", text } });
    const fail = (phase: Phase, problem: FilesProblem) => put({ phase, said: { tone: "bad", text: sayFilesProblem(problem, desktop) } });

    /** The file as it is there now, against what this started from. */
    function meet(now: TextFile, sent: boolean): void {
      // The same words under another version (someone changed it and back) are no conflict either.
      if (now.text === st.file.text) {
        return put({ file: now, phase: "editing", theirs: null, said: sent ? { tone: "care", text: `Your save isn't in the file on ${desktop}. You can save again: if the first one still arrives, ${desktop} takes only one of them.` } : null });
      }
      if (now.text === bytes()) return saved(now, sent ? `Saved. The file on ${desktop} has your text.` : `The file on ${desktop} already says this.`);
      put({ phase: "conflict", theirs: now, said: { tone: "care", text: sent
        ? `${path} on ${desktop} is now neither what you opened nor what you sent. Your save may have been done and changed since.`
        : `${path} changed on ${desktop} since you opened it. Nothing was overwritten.` } });
    }
    async function look(sent: boolean): Promise<void> {
      if (st.checking) return;
      put({ checking: true });
      const got = await client.read(place, path);
      put({ checking: false });
      if (got.ok && got.value.kind === "text") return meet(got.value, sent);
      if (got.ok) return put({ phase: "stranded", said: { tone: "bad", text: `${path} isn't a text file on ${desktop} any more. Your text is still here.` } });
      const gone = got.problem.kind === "moved" || got.problem.kind === "declined" || got.problem.kind === "not_found";
      fail(gone ? "stranded" : st.phase, got.problem);
    }

    return {
      key: keyOf(place, path), place, path, dirty,
      get: () => st,
      subscribe(fn) { mine.add(fn); return () => { mine.delete(fn); }; },
      type(text) { if (st.phase === "editing" && !st.checking && text !== st.text) put({ text, said: null }); },
      async save(sure) {
        if (st.phase !== "editing" || st.checking || !dirty()) return;
        put({ phase: "saving", said: null });
        const got = await client.save(st.file, bytes(), sure);
        if (got.ok) return saved(got.value, `Saved to ${desktop}.`);
        switch (got.problem.kind) {
          case "uncertain": return fail("unsure", got.problem);
          case "moved": case "declined": case "not_found": return fail("stranded", got.problem);
          case "changed":
            fail("editing", got.problem);
            return look(false);
          default: return fail("editing", got.problem);
        }
      },
      async check() { if (st.phase === "unsure" || st.phase === "stranded" || st.phase === "editing") await look(st.phase === "unsure"); },
      keepMine() {
        // Line ends and all else that the field hides follow the file that is there now.
        if (st.phase !== "conflict" || !st.theirs) return;
        const why = readOnly(st.theirs);
        if (why) return put({ said: { tone: "bad", text: sayReadOnly(why, desktop) } });
        put({ file: st.theirs, theirs: null, phase: "editing", said: { tone: "care", text: "Your text now replaces the newer version, once you save. Look at what that changes first." } });
      },
      takeTheirs() { if (st.phase === "conflict" && st.theirs) saved(st.theirs, `This is the version on ${desktop}. Your text is gone.`); },
    };
  }

  return {
    open(client, desktop, file) {
      const key = keyOf(file.place, file.path), old = all.get(key);
      if (old?.dirty()) {
        // A newer file, found by opening it again, is told before the next save finds it.
        if (old.get().phase === "editing" && !old.get().checking && old.get().file.version !== file.version) void old.check();
        return old;
      }
      const fresh = make(client, desktop, file);
      all.set(key, fresh);
      tell(heard);
      return fresh;
    },
    find: (place, path) => all.get(keyOf(place, path)) ?? null,
    unsaved: (nodeId, project) => [...all.values()].filter((e) => e.place.nodeId === nodeId && e.place.project === project && e.dirty()),
    drop(edit) { if (all.get(edit.key) === edit) { all.delete(edit.key); tell(heard); } },
    forget(nodeId) { for (const [k, e] of all) if (e.place.nodeId === nodeId) all.delete(k); tell(heard); },
    count: () => [...all.values()].filter((e) => e.dirty()).length,
    subscribe(fn) { heard.add(fn); return () => { heard.delete(fn); }; },
  };
}
