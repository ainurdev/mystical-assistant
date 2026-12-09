/* One file's diff in a commit (`git show <sha> -- <path>`) as rows a commit tab
 * can number: git's own header lines (diff, index, ---/+++) go, each hunk opens
 * with its @@ line, and every line after carries the old and new line it sits
 * on. A combined diff (a merge's `@@@`) has two columns of marks; it is shown
 * as text, unnumbered, rather than numbered wrong. Pure, for commitdiff.check.ts. */

export type Row =
  | { t: "hunk"; text: string }
  | { t: "add" | "del" | "ctx"; text: string; old?: number; new?: number }
  | { t: "note"; text: string };

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;

export function diffRows(diff: string): Row[] {
  const rows: Row[] = [];
  let o = 0, n = 0, inHunk = false, combined = false;
  for (const l of diff.split("\n")) {
    if (!inHunk && !combined) {
      if (l.startsWith("@@@")) { combined = true; rows.push({ t: "hunk", text: l }); continue; }
      const h = HUNK.exec(l);
      if (h) { o = +h[1]; n = +h[2]; inHunk = true; rows.push({ t: "hunk", text: l }); continue; }
      if (/^Binary files /.test(l)) rows.push({ t: "note", text: "Binary file: no text to show." });
      continue;   // diff --git, index, ---, +++, mode lines
    }
    if (combined) {
      const m = l.slice(0, 2);
      if (l) rows.push(l.startsWith("@@@") ? { t: "hunk", text: l } : { t: m.includes("+") ? "add" : m.includes("-") ? "del" : "ctx", text: l });
      continue;
    }
    const h = HUNK.exec(l);
    if (h) { o = +h[1]; n = +h[2]; rows.push({ t: "hunk", text: l }); continue; }
    if (l.startsWith("\\")) { rows.push({ t: "note", text: l.slice(2) }); continue; }
    if (l.startsWith("+")) rows.push({ t: "add", text: l.slice(1), new: n++ });
    else if (l.startsWith("-")) rows.push({ t: "del", text: l.slice(1), old: o++ });
    else if (l.startsWith(" ")) rows.push({ t: "ctx", text: l.slice(1), old: o++, new: n++ });
    else if (l.startsWith("diff ")) inHunk = false;   // the next file of a multi-file diff
  }
  return rows;
}
