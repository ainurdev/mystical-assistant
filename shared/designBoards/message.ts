/**
 * Feedback as the message an agent reads: lib/designframe.ts `commentsMessage`, word for word, and
 * after a page's file the version it had when this was sent. The desktop keeps no version with a comment,
 * so nothing says which one a comment was written on.
 *
 * The last line is a reference made for this one message. A desktop at 89bc66d1 gives a phone nothing
 * else to know its message by after a lost reply: two people can send the same words.
 */
import type { Board, Comment } from "./wire.ts";

export const refLine = (ref: string): string => `(Feedback reference ${ref})`;

/** `versions`: by page name. A page without one has none that means anything. */
export function feedbackText(board: Board, comments: readonly Comment[], note: string, versions: ReadonlyMap<string, number>, ref: string): string {
  const lines: string[] = [`Design feedback on "${board.title}" (board ${board.id}). Edit the page files and I'll see it live.`];
  if (note.trim()) lines.push(note.trim());
  for (const page of board.pages) {
    const mine = comments.filter((c) => c.page === page.name), v = versions.get(page.name);
    if (!mine.length) continue;
    lines.push(`\nPage "${page.name}" (${page.file}${v === undefined ? "" : `, version ${v} when this was sent`}):`);
    mine.forEach((c, i) => {
      const where = (c.about ? `${c.about}${c.selector ? ` [${c.selector}]` : ""}` : c.x || c.y ? `at ${Math.round(c.x)},${Math.round(c.y)}` : "the whole page") + (page.url && c.path ? ` on ${c.path}` : "");
      if (c.kind === "tweak") lines.push(`${i + 1}. Apply these exact values to ${where}: ${c.changes.map((ch) => `${ch.prop}: ${ch.from || "unset"} → ${ch.to}`).join("; ")}${c.text ? `. ${c.text}` : ""}`);
      else if (c.kind === "draw") lines.push(`${i + 1}. I drew around ${where}${c.text ? `: ${c.text}` : " (no comment: look at what's marked there)"}`);
      else {
        const looks = Object.entries(c.styles).slice(0, 4).map(([k, x]) => `${k} ${x}`).join(", ");
        lines.push(`${i + 1}. On ${where}${looks ? ` (now ${looks})` : ""}: ${c.text}`);
      }
    });
  }
  lines.push(`\n${refLine(ref)}`);
  return lines.join("\n");
}
