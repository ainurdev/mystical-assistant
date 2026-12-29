/**
 * When a desktop's settings and Git levels have to go from this phone, by what the lists heard.
 *
 * A page hears only its own requests. The lists also hear, every few seconds, that a desktop removed this phone, lowered
 * its access, or that another machine answers at its address (`Machine.trouble`). Each of those is told once for
 * every read that found it, right when it is found. Silence is never told: it takes nothing away, and it gives
 * nothing back either. What was shut stays shut until a person presses.
 */
import { endsAccess } from "../../../shared/deviceRuns/index.ts";
import type { Problem } from "../../../shared/node/index.ts";
import type { Desktops } from "../data/desktops";

export function watchStanding(desktops: Pick<Desktops, "data" | "contact" | "level" | "subscribe">, shut: (nodeId: string, problem: Problem) => void): () => void {
  /** What was told last, by desktop. A new read makes new ones. */
  const told = new Map<string, unknown>();
  return desktops.subscribe(() => {
    const { machines } = desktops.data();
    for (const id of [...told.keys()]) if (!machines.some((m) => m.id === id)) told.delete(id);
    for (const { id } of machines) {
      const { problem, desktop } = desktops.contact(id), level = desktops.level(id);
      const ends = problem && endsAccess(problem) ? problem : null, sign = ends ?? (level && level !== "admin" ? desktop : null);
      if (!sign || told.get(id) === sign) continue;
      told.set(id, sign);
      shut(id, ends ?? { kind: "access", message: `this phone's access there is "${level}"` });
    }
  });
}
