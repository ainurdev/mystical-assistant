/** Which heading a task stands under, by what it needs: the dashboard's own order (groupTasks at 89bc66d1). */
import { refOf, type BoardTask } from "./wire.ts";

export type GroupId = "needs" | "moving" | "yours" | "team" | "done" | "later";
export interface Group { id: GroupId; tasks: BoardTask[] }
const ORDER: readonly GroupId[] = ["needs", "moving", "yours", "team", "done", "later"];
/** The team's own mark in a title, "⏸️ (deferred to Phase 3)". */
export const deferred = (name: string): boolean => /⏸|\(deferred(\s+to\s+[^)]*)?\)\s*$/i.test(name);

export function groupOf(t: BoardTask): GroupId {
  const r = t.request;
  if (r?.asks || r?.status === "failed") return "needs";
  if (r?.status === "queued" || r?.status === "running") return "moving";
  if (r?.status === "done") return "done";
  if (deferred(t.name)) return "later";
  return /progress|doing/i.test(t.column ?? "") ? "moving" : t.mine ? "yours" : "team";
}
/** `order`: refs as Rivendell's todolist has them. Those come first in their group, the rest stay as they came. */
export function groupsOf(tasks: readonly BoardTask[], order: readonly string[] = [], find = ""): Group[] {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean), at = new Map(order.map((r, i) => [r, i]));
  const hit = tasks.filter((t) => { const all = `${t.key ?? ""} ${t.name} ${t.board} ${t.column ?? ""} ${t.people.join(" ")}`.toLowerCase(); return words.every((w) => all.includes(w)); });
  const rank = (t: BoardTask) => at.get(refOf(t)) ?? Number.MAX_SAFE_INTEGER;
  return ORDER.map((id) => ({ id, tasks: hit.filter((t) => groupOf(t) === id).sort((a, b) => rank(a) - rank(b)) })).filter((g) => g.tasks.length > 0);
}
