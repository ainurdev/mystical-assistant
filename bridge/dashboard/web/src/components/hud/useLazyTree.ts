import { useMemo, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { code, queryClient } from "../../lib/queries";
import { lazyRows, levelOf, readOpen, wantedLevels, writeOpen, type LazyRow, type Level, type Levels } from "../../lib/lazytree";

const NO_PATHS: string[] = [];

/** A working tree read a level at a time (lib/lazytree), for FILES and the file window's
 *  EXPLORER: the root's level, then each open folder's once its parent's has come back.
 *  The open folders are kept per project and branch in this browser, shared by both. */
export function useLazyTree(project: string | null, branch: string | undefined) {
  const treeId = `${project}\n${branch ?? ""}`;
  const [open, setOpenState] = useState<Set<string>>(() => readOpen(treeId));
  const [openFor, setOpenFor] = useState(treeId);
  if (openFor !== treeId) { setOpenFor(treeId); setOpenState(readOpen(treeId)); }
  const setOpen = (f: (o: Set<string>) => Set<string>) =>
    setOpenState((o) => { const n = f(o); if (n !== o) writeOpen(treeId, n); return n; });

  const args = { project: project ?? "", branch: branch || undefined };
  const rootQ = useQuery({ ...code.treeLevel({ ...args, dir: "/" }), enabled: !!project });
  const rootAns = project && !rootQ.isError ? rootQ.data : undefined;
  // A bridge older than the level read answers with the whole tree: every level is cut from it.
  const whole = rootAns && rootAns.leaves === undefined ? rootAns.files : null;
  const [levels, setLevels] = useState<Levels>(new Map());
  const wanted = useMemo(() => whole ? [] : wantedLevels(levels, open).filter((d) => d), [whole, levels, open]);
  const levelQs = useQueries({ queries: wanted.map((dir) => ({ ...code.treeLevel({ ...args, dir }), enabled: !!project })) });
  // One map from the answers, rebuilt only when one of them changes (its data is the cache's
  // object). Set while rendering, so a level that lands draws in the same pass.
  const answers = [rootAns, ...levelQs.map((q) => (q.isError ? undefined : q.data))];
  const deps: unknown[] = whole ? [whole, open] : answers;
  const lastDeps = useRef<unknown[]>([]);
  if (deps.length !== lastDeps.current.length || deps.some((a, i) => a !== lastDeps.current[i])) {
    lastDeps.current = deps;
    const m = new Map<string, Level>();
    if (whole) {
      // Every open folder on screen, cut from the one answer: wantedLevels walks only what's
      // cut so far, so go again until a pass adds nothing.
      m.set("", levelOf(whole, ""));
      for (let more = true; more;) {
        more = false;
        for (const d of wantedLevels(m, open)) if (!m.has(d)) { m.set(d, levelOf(whole, d)); more = true; }
      }
    } else {
      if (rootAns?.leaves) m.set("", { dirs: rootAns.dirs, leaves: rootAns.leaves });
      wanted.forEach((d, i) => { const a = answers[i + 1]; if (a?.leaves) m.set(d, { dirs: a.dirs, leaves: a.leaves }); });
    }
    setLevels(m);
  }
  const rows: LazyRow[] = useMemo(() => lazyRows(levels, open), [levels, open]);
  return {
    open, setOpen, levels, rows, whole, args,
    // .gitignore'd paths, as prefixes — listed like everything else, just dimmed.
    ignored: rootAns?.ignored ?? NO_PATHS,
    root: rootAns?.root ?? "",   // the tree's absolute dir, for Show in Finder
    // Has the root's level come back? An empty list before it means "not read yet", not "nothing here".
    ready: !!project && !rootQ.isPending,
    pending: !!project && rootQ.isPending,
  };
}

type Lazy = ReturnType<typeof useLazyTree>;

/** Every path in the tree, read only while `want` (a find field, a quick-open list): on a big
 *  repo on a paired machine it is 1.9 MB. `pending` while that read is on its way. */
export function useWholeTree(t: Lazy, want: boolean): { paths: string[]; pending: boolean } {
  const q = useQuery({ ...code.tree(t.args), enabled: !!t.args.project && want && !t.whole });
  if (t.whole) return { paths: t.whole, pending: false };
  return { paths: (!q.isError && q.data?.files) || NO_PATHS, pending: want && q.isPending };
}

/** The same list, once, for code that needs it now (an import to resolve): from the cache when fresh. */
export async function wholeTree(t: Lazy): Promise<string[]> {
  if (t.whole) return t.whole;
  if (!t.args.project) return [];
  try { return (await queryClient.fetchQuery({ ...code.tree(t.args), staleTime: 60_000 })).files; } catch { return []; }
}
