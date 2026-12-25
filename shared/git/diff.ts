/** Git's own words, taken apart: a patch into lines, and whose patch it is. */

export interface DiffLine { kind: "add" | "del" | "hunk" | "same" | "note"; text: string }

/** The lines a person reads. The file header goes, except what it alone says (a new mode, a binary file, a move). */
export function diffLines(diff: string): DiffLine[] {
  const out: DiffLine[] = [];
  let body = false;
  for (const line of diff.replace(/\n$/, "").split("\n")) {
    if (line.startsWith("diff --")) body = false;
    if (/^@@+ /.test(line)) { body = true; out.push({ kind: "hunk", text: line }); }
    else if (!body) { if (/^(new file|deleted file|old mode|new mode|rename |Binary files|GIT binary)/.test(line)) out.push({ kind: "note", text: line }); }
    else out.push({ kind: line[0] === "+" ? "add" : line[0] === "-" ? "del" : line[0] === "\\" ? "note" : "same", text: line });
  }
  return out;
}

/** As git writes a name it finds unusual: "caf\303\251.txt" in quotes. */
function quoted(path: string): string {
  const named: Record<number, string> = { 7: "a", 8: "b", 9: "t", 10: "n", 11: "v", 12: "f", 13: "r", 34: '"', 92: "\\" };
  // encodeURIComponent is the UTF-8 encoder every engine has. A name that isn't text throws there.
  const bytes = encodeURIComponent(path).match(/%[0-9A-F]{2}|./g) ?? [];
  return bytes.map((b) => {
    const n = b.length === 3 ? parseInt(b.slice(1), 16) : b.charCodeAt(0);
    return named[n] ? `\\${named[n]}` : n < 32 || n > 126 ? `\\${n.toString(8).padStart(3, "0")}` : String.fromCharCode(n);
  }).join("");
}

const names = (part: string, path: string): boolean => {
  const first = part.split("\n", 1)[0]!;
  if (!first.startsWith("diff --git ")) return false;
  try {
    // Which letter stands before the name, or none, is that machine's own git setting.
    return ["", "b/", "w/", "i/"].some((p) => first.endsWith(` ${p}${path}`) || first.endsWith(` "${p}${quoted(path)}"`));
  } catch {
    return false;
  }
};
/** A line of a file has a mark before it, so only git's own header starts like this. */
const parts = (diff: string): string[] => diff.split(/^(?=diff --git )/m).filter(Boolean);

/**
 * Whether this patch is of exactly `path`, and of nothing else. The desktop follows a symbolic
 * link before it runs git: asked about the link, it answers about the file behind it. And git
 * reads "[id].ts" as a pattern, so "i.ts" comes along. Either way the desktop would act on more or
 * other files than were named.
 */
export const isDiffOf = (diff: string, path: string): boolean => { const all = parts(diff); return all.length === 1 && names(all[0]!, path); };
/** The part that is about `path`, where a pattern brought others along. Else all of it. */
export const partOf = (diff: string, path: string): string => parts(diff).find((p) => names(p, path)) ?? diff;
