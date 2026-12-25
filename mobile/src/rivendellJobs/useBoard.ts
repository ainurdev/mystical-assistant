/* The reading behind the panel: now, every so often while someone can see it, and on return. */
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { endsAccess, latest, type Board, type RivendellJobsClient } from "../../../shared/rivendellJobs/index.ts";
import type { Problem } from "../../../shared/node/index.ts";

const EVERY_MS = 15_000;
export interface Reading { board: Board | null; at: number | null; problem: Problem | null; loading: boolean; reload: () => void; lose: (p: Problem) => void }
const NOTHING = { board: null, at: null, problem: null } as const;

/** Leaving the app drops the jobs, from memory too, and coming back asks again. A lost connection keeps them, with the
 *  problem beside them; an access that ended doesn't. An answer that was overtaken is dropped. */
export function useBoard(client: RivendellJobsClient): Reading {
  const [got, setGot] = useState<Omit<Reading, "reload" | "lose">>({ ...NOTHING, loading: true });
  const [only] = useState(latest), last = useRef<Board | null>(null);
  const read = useCallback((quiet: boolean) => {
    if (AppState.currentState === "background" || (quiet && only.busy)) return;
    const mine = only.begin();
    if (!quiet) setGot((g) => ({ ...g, loading: true }));
    void client.read(last.current).then((r) => {
      if (!only.finish(mine)) return;
      if (r.ok) { last.current = r.value; setGot({ board: r.value, at: Date.now() / 1000, problem: null, loading: false }); return; }
      if (endsAccess(r.problem)) last.current = null;
      setGot((g) => ({ ...(endsAccess(r.problem) ? NOTHING : g), problem: r.problem, loading: false }));
    });
  }, [client, only]);
  useEffect(() => {
    // Also when the client is another one: a phone that was paired again starts from nothing.
    const forget = () => { only.cancel(); last.current = null; setGot({ ...NOTHING, loading: true }); };
    forget();
    read(false);
    const timer = setInterval(() => read(true), EVERY_MS);
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") read(false);
      else if (s === "background") forget();
    });
    return () => { only.cancel(); clearInterval(timer); sub.remove(); };
  }, [read, only]);
  /** Something else found out that the access ended: nothing read before stays, nor what is still on its way. */
  const lose = useCallback((problem: Problem) => { only.cancel(); last.current = null; setGot({ ...NOTHING, problem, loading: false }); }, [only]);
  return { ...got, reload: useCallback(() => read(false), [read]), lose };
}
