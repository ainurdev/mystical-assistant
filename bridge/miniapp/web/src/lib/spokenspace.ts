/* Where a space belongs between spoken words and the text they land in. The dashboard's
   lib/spokenspace.ts, word for word below this line (voice.check.ts holds them together). */

// Scripts written without spaces between words.
const SOLID = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}　-〿＀-￯]/u;

/** `text` with the space it needs between what stands before and after it. */
export function spaced(text: string, before: string, after: string): string {
  if (!text) return "";
  const a = [...text][0], z = [...text].at(-1)!;
  const lead = before && !/[\s([{"'“‘«¿¡/@#-]$/u.test(before) && !/^[.,;:!?…)\]}»”’%]/u.test(a) && !(SOLID.test(before) && SOLID.test(a));
  const trail = after && /^[\p{L}\p{N}([{"“‘«¿¡@#`*_]/u.test(after) && !(SOLID.test(z) && SOLID.test(after));
  return (lead ? " " : "") + text + (trail ? " " : "");
}

/** Text that waits for its place in another chat's draft, which is not in the editor any more. */
export const behind = (draft: string, text: string) => draft + spaced(text.trim(), draft.slice(-1), "");
