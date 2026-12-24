/** The board describes the checkout. Only a receipt can credit the task itself. */
import type { CompareFile, GitFile, LedgerCommit } from "../api.ts";

export type Part = "files" | "local" | "shipped" | "recent";
export type Checkout = {
  tree: string; branch: string; main: boolean; upstream: string; base: string;
  dirty: number; local: number; shipped: number; behind: number; shared?: number[]; node?: string;
};
export type TaskGit = Checkout | { error: string };
/** `overlap` is absent from an older bridge. */
export type TaskCheckouts = { tasks: Record<string, TaskGit>; node?: string; overlap?: import("./overlap.ts").Overlaps };
export type Receipt = { kind: "push" | "commit"; count: number; ts: number; sha?: string };
export type InspectParams = { session: string; task?: string; tree?: string; ref?: string; expected?: string };
export type InspectTarget = InspectParams & {
  picker?: boolean; seq?: number; title?: string; shared?: number[]; part?: Part;
};
export type Inspection = {
  home: string; branch: string; node?: string; base: string;
  refs: string[]; trees: { path: string; branch: string; head: string; is_main: boolean }[];
} & ((Checkout & { files: GitFile[]; commits: LedgerCommit[]; published: LedgerCommit[]; recent: LedgerCommit[]; ref?: undefined })
  | { ref: string; comparison: CompareFile[]; recent: LedgerCommit[]; count: number | null });

export function inspectionParams({ session, task, tree, ref, expected }: InspectTarget): InspectParams {
  return { session, task, tree, ref, expected };
}

export const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
export const sharedBy = (seq: number[]) =>
  seq.slice(0, 5).map((n) => `#${n}`).join(", ") + (seq.length > 5 ? ` +${seq.length - 5}` : "");

export function parts(g: Checkout) {
  const items: { part: Part; short: string; label: string }[] = [];
  if (g.dirty) items.push({ part: "files", short: plural(g.dirty, g.shared ? "shared path" : "changed path"),
    label: `${plural(g.dirty, "changed path")} uncommitted` });   // git's count: see lib/changedfiles changedCount
  if (g.local) {
    const where = g.upstream ? "to push" : "local";
    items.push({ part: "local", short: `${g.local} ${where}`,
      label: plural(g.local, "commit") + (g.upstream ? " to push" : g.base ? " vs " + g.base : " only here") });
  }
  if (g.shipped) {
    const remote = g.upstream.startsWith("origin/") ? "origin" : "upstream";
    items.push({ part: "shipped", short: `${g.shipped} on ${remote}`, label: `${plural(g.shipped, "commit")} on ${remote}` });
  }
  if (!items.length) items.push({ part: "recent", short: g.behind ? `${g.behind} behind` : "Clean",
    label: g.behind ? `${plural(g.behind, "commit")} behind ${g.upstream}` : "Clean worktree" });
  return items;
}
