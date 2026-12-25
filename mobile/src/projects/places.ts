/* Which checkout the next chat works in, when the person picked one, and the start that keeps to it.

   A pick belongs to one desktop and one project, by both ids, and holds the checkout as it was
   seen. `placeStart` is what the app calls between Start and the first prompt. It uses the pick,
   or what the sheet's own "Where it edits" says, and never a third place. When the two disagree
   it stops: whichever it took would be a folder somebody didn't mean.

   In memory only. A pick from yesterday is a folder nobody looked at today. */
import { placeChat, sayProjectProblem, type Checkout, type Placed, type ProjectsClient, type Where } from "../../../shared/projects/index.ts";

export interface Places {
  get(machine: string, project: string): Checkout | null;
  pick(checkout: Checkout): void;
  clear(machine: string, project?: string): void;
  subscribe(fn: () => void): () => void;
}

export function createPlaces(): Places {
  const picks = new Map<string, Checkout>(), heard = new Set<() => void>();
  const key = (machine: string, project: string) => JSON.stringify([machine, project]);
  const tell = () => { for (const fn of [...heard]) fn(); };
  return {
    get: (machine, project) => picks.get(key(machine, project)) ?? null,
    pick(c) { picks.set(key(c.nodeId, c.project), c); tell(); },
    clear(machine, project) {
      for (const [k, c] of picks) if (c.nodeId === machine && (project === undefined || c.project === project)) picks.delete(k);
      tell();
    },
    subscribe(fn) { heard.add(fn); return () => { heard.delete(fn); }; },
  };
}

export const nameOf = (c: Checkout): string => (c.main ? "the main checkout" : c.branch ?? c.path.split("/").pop() ?? c.path);

/** An empty chat where the person said, or an Error with the line to show. Nothing was sent in it.
 *  A worktree made before a failure becomes the pick, so Start again uses it and makes no second. */
export async function placeStart(client: ProjectsClient, places: Places, desktop: string, r: { project: string; worktree: boolean; text: string }): Promise<Extract<Placed, { ok: true }>> {
  const picked = places.get(client.nodeId, r.project);
  if (picked && !picked.main && !r.worktree) throw new Error(`You picked ${nameOf(picked)} and also "Main checkout". Clear the worktree beside Start, or choose "New worktree" to use it.`);
  const where: Where = picked ? { k: "checkout", checkout: picked } : r.worktree ? { k: "new", text: r.text } : { k: "main" };
  const got = await placeChat(client, r.project, where);
  if (got.ok) { if (places.get(client.nodeId, r.project) === picked) places.clear(client.nodeId, r.project); return got; }
  if (got.made) places.pick(got.made);
  throw new Error(sayProjectProblem(got.problem, desktop) + (got.problem.kind === "uncertain" ? " Your message wasn't sent." : "") + (got.made ? ` The worktree ${nameOf(got.made)} was made. Start again uses that one.` : ""));
}
