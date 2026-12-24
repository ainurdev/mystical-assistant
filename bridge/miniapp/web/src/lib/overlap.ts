/** Tasks of one Butler that changed the same files (bridge/butler_overlap.py). The same file in both
 *  apps. A shared file is a potential conflict: no word here may say more than that. */
export type OverlapSide = {
  id: string; seq: number; title: string; state: string; session: string; node_name: string; tree: string; branch: string;
};
/** Each side's own row for the file, in the order of the pair's tasks: `old` is where it moved it from. */
export type OverlapFile = { path: string; sides: { path: string; old?: string; part: "files" | "local" }[] };
export type OverlapPair = { tasks: OverlapSide[]; count: number; files: OverlapFile[]; same_checkout: boolean; notes: string[] };
export type Overlaps = { pairs: OverlapPair[]; unchecked: { id: string; seq: number; why: string }[]; error?: string };

export type MyOverlap = { other: OverlapSide; pair: OverlapPair };

/** The pairs one task is in, seen from it. */
export function overlapsOf(all: Overlaps | undefined, task: string): MyOverlap[] {
  return (all?.pairs ?? []).flatMap((pair) => {
    const i = pair.tasks.findIndex((t) => t.id === task);
    return i < 0 || pair.tasks.length !== 2 ? [] : [{ other: pair.tasks[1 - i], pair }];
  });
}

export const uncheckedOf = (all: Overlaps | undefined, task: string) => all?.unchecked.find((u) => u.id === task)?.why ?? "";

/** "#5", or "#5 +2" for a task that shares files with three. */
export const withWhom = (mine: MyOverlap[]) => `#${mine[0].other.seq}${mine.length > 1 ? ` +${mine.length - 1}` : ""}`;

export const filesWord = (n: number) => `${n} shared file${n === 1 ? "" : "s"}`;

/** The path, or where each side moved it. */
export function fileWord(f: OverlapFile): string {
  const moves = [...new Set(f.sides.filter((s) => s.old).map((s) => `${s.old} → ${s.path}`))];
  return moves.join("; ") || f.path;
}

/** Where the inspector opens for one side: its uncommitted files if a shared one is among them. */
export function partOf(pair: OverlapPair, task: string): "files" | "local" {
  const i = pair.tasks.findIndex((t) => t.id === task);
  return pair.files.some((f) => f.sides[i]?.part === "files") ? "files" : "local";
}

export const OVERLAP_HINT = "A shared file may conflict or may merge cleanly. Check the combined result keeps both changes.";
