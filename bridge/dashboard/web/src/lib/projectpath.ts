import { splitRemoteKey } from "./nodes.ts";

/** Where a machine keeps its projects (GET /local/projects' base and home); absent on an older bridge. */
export interface Roots { base?: string | null; home?: string | null }

/** A project key's folder on disk, as its machine has it: "/x" under that machine's projects
 *  folder, "~" or "~/x" (an outside folder you allowed) under its home. A node's project
 *  ("@<node>/<path>") is read against that node's roots. null when the machine's roots
 *  aren't known yet, or the key is a sidebar group with no folder (Rivendell jobs, Shared). */
export function projectPath(key: string, here: Roots | undefined, nodes: Record<string, Roots | undefined> = {}): string | null {
  const r = splitRemoteKey(key);
  const roots = r ? nodes[r.node] : here;
  let rel = r ? r.rel : key;
  if (rel.startsWith("/~")) rel = rel.slice(1);
  if (rel.startsWith("~")) return roots?.home ? roots.home.replace(/\/+$/, "") + rel.slice(1) : null;
  if (!rel.startsWith("/") || rel === "/") return null;
  return roots?.base ? roots.base.replace(/\/+$/, "") + rel : null;
}
