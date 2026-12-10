// Run: node --experimental-strip-types src/lib/pathcomplete.check.ts  (from web/)
//
// NEW PROJECT's path field: the ghost, the matched part, and what each key does.
// A wrong key rule submits a half-typed folder or eats a Backspace.
import { accepted, firstHighlight, ghostFor, keyAct, lastSegment, matchRange, moved, rowMeta } from "./pathcomplete.ts";
import type { PathRow } from "./pathcomplete.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const same = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} (got ${JSON.stringify(got)})`);

const row = (path: string, git = false, branch = ""): PathRow => ({ name: path.slice(path.lastIndexOf("/") + 1), path, git, branch });

same(lastSegment("~/Doc"), "Doc", "the segment is after the last slash");
same(lastSegment("~/Documents/"), "", "a trailing slash types a new segment");
same(lastSegment("~"), "", "~ alone lists home");
same(lastSegment("proj"), "proj", "a plain name is all segment");

same(ghostFor("~/doc", row("~/Documents")), "uments", "the ghost is the rest of the top path, case aside");
same(ghostFor("~/um", row("~/Documents")), "", "a substring match has no ghost");
same(ghostFor("", row("~/Documents")), "", "an empty field has no ghost");
same(ghostFor("~/Documents", row("~/Documents")), "", "nothing left to complete");
same(ghostFor("x", undefined), "", "no rows, no ghost");

same(matchRange(row("~/Documents"), "doc"), [2, 5], "the match is drawn in the row's name");
same(matchRange(row("doc/mydoc"), "doc"), [6, 9], "never in the parent typed before it");
same(matchRange(row("~/a"), ""), null, "no segment, nothing drawn");

same(accepted(row("~/Documents")), "~/Documents/", "Tab adds the slash so the next level lists");
same(firstHighlight("~/d", 3), 0, "typing highlights the top row");
same(firstHighlight("", 3), -1, "suggestions open with none highlighted");

same(moved(-1, 1, 3), 0, "↓ from none is the first row");
same(moved(-1, -1, 3), 2, "↑ from none is the last row");
same(moved(2, 1, 3), 0, "↓ wraps");
same(moved(0, -1, 3), 2, "↑ wraps");
same(moved(0, 1, 0), -1, "no rows, no highlight");

const st = { open: true, hi: 0, count: 3, ghost: "uments" };
same(keyAct("Tab", st), "accept", "Tab accepts");
same(keyAct("Tab", { ...st, shift: true }), null, "Shift+Tab leaves the field");
same(keyAct("Tab", { ...st, hi: -1, ghost: "" }), null, "Tab with nothing to accept leaves the field");
same(keyAct("Tab", { ...st, open: false }), null, "Tab with the list closed leaves the field");
same(keyAct("Enter", st), "pick", "Enter picks the highlighted row");
same(keyAct("Enter", { ...st, hi: -1 }), null, "Enter with no highlight is left alone");
same(keyAct("Enter", { ...st, open: false }), null, "Enter with the list closed is left alone");
same(keyAct("ArrowDown", st), "next", "↓ moves");
same(keyAct("ArrowUp", st), "prev", "↑ moves");
same(keyAct("ArrowDown", { ...st, open: false }), "open", "↓ on a closed list opens it");
same(keyAct("Escape", st), "close", "Esc closes the list");
same(keyAct("Escape", { ...st, open: false }), null, "Esc with the list closed is the form's");
same(keyAct("Backspace", st), null, "Backspace always deletes, even after a slash");
same(keyAct("Enter", { ...st, mod: true }), null, "a modified key is never ours");

same(rowMeta(row("a", true, "main")), "git · main", "a repo shows its branch");
same(rowMeta(row("a", true, "")), "git", "a repo whose HEAD can't be read");
same(rowMeta(row("a")), "no git", "a plain folder");
