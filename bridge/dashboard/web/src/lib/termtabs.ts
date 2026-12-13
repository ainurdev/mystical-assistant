/* Terminal tabs (lib/itemtabs TermItem) against the terminal lists (bridge/terminals.py info):
 * which tabs show a terminal that is gone, where a new one opens, and how a row names one.
 *
 * A tab whose terminal ends while it is on screen closes itself: XtermPane hears it in the
 * socket's close code. One that isn't on screen (another window's, a tab you weren't on when its
 * shell exited, every tab after the bridge restarted) goes once its machine's list has left it
 * out for GRACE, since a terminal opened a moment ago may be missing from a list read just before.
 * Only a list from a bridge that has TERMINALS (v 2) counts: a machine whose list can't be read,
 * or is older, keeps its tabs. Pure, for termtabs.check.ts. */

import type { TermList } from "../api.ts";
import { itemOf } from "./itemtabs.ts";
import { holds, splitRemoteKey, type MergedProject } from "./nodes.ts";

export const GRACE = 15_000;

/** The terminal tabs among `ids` whose terminal is gone, and since when each tab still kept was
 *  missing from its machine's list (`missing`, as the last call left it). `lists`: by machine, "" this one. */
export function goneTerms(ids: string[], lists: Record<string, TermList | undefined>, missing: ReadonlyMap<string, number>,
  now: number): { gone: string[]; missing: Map<string, number> } {
  const next = new Map<string, number>();
  const gone: string[] = [];
  for (const id of new Set(ids)) {
    const it = itemOf(id);
    if (it?.kind !== "term") continue;
    const list = lists[it.node];
    if (list?.v !== 2 || list.terminals.some((t) => t.id === it.id)) continue;
    const since = missing.get(id) ?? now;
    if (now - since >= GRACE) gone.push(id);
    else next.set(id, since);
  }
  return { gone, missing: next };
}

/** The machines the terminal tabs among `ids` are on, "" for this one. */
export const termMachines = (ids: string[]): string[] =>
  [...new Set(ids.map(itemOf).flatMap((it) => (it?.kind === "term" ? [it.node] : [])))];

/** Where a terminal's shell is, short enough for a row: a long path keeps its last two folders. */
export function shortWhere(where: string | undefined): string {
  if (!where) return "";
  if (where.length <= 26) return where;
  const parts = where.split("/").filter(Boolean);
  return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : where;
}

/** The path `project` has on machine `node` ("" this one), or null when that machine hasn't it.
 *  `project` is this machine's path, or "@<node>/<its path there>" for a chat's project on a
 *  node (lib/nodes remoteKey); `merged` matches one project across machines (lib/nodes mergeProjects). */
export function projectOn(node: string, project: string | null | undefined, merged: MergedProject[]): string | null {
  if (!project) return null;
  const r = splitRemoteKey(project);
  if (r && r.node === node) return r.rel;
  if (!r && !node) return project;
  const row = merged.find((p) => p.key === project || (r ? holds(p, r.node, r.rel) : p.on[""] === project));
  return row?.on[node] ?? null;
}

/** A project's name off its path or key. */
export const projectName = (p: string) => p.replace(/\/+$/, "").split("/").pop() || p;
