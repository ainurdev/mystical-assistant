/* Which desktop's release notes are open. A desktop that leaves the list takes its page along for good:
   paired again, it opens nothing by itself. `on` false keeps the page while it slides away. */
import { useEffect, useState } from "react";
import type { Machine } from "../sidebar";

export interface ReleaseNotesNav { machine: Machine | undefined; on: boolean; open: (id: string) => void; close: () => void }

export function useReleaseNotes(machines: readonly Machine[]): ReleaseNotesNav {
  const [at, setAt] = useState<{ id: string; on: boolean } | null>(null), machine = at ? machines.find((m) => m.id === at.id) : undefined, gone = !!at && !machine;
  useEffect(() => { if (gone) setAt(null); }, [gone]);
  return { machine, on: !!at?.on, open: (id) => setAt({ id, on: true }), close: () => setAt((was) => was && { ...was, on: false }) };
}
