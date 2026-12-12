/** What a Source chat shows of its spin-offs, dashboard only (MYS-13, B · TRAY,
 *  .mystical/design-drafts/spinoff-source-quiet): its sidebar tray and its Follow turn's tags.
 *
 *  Why not in lib/spinfamily: that file is the Mini App's too, byte for byte, and neither of
 *  these is drawn there. Pure, so the checks read it as the sidebar and the transcript do. */

import type { SpunRow } from "./spinfamily.ts";

/** The tray under a Source's row: the spin-offs the list shows that want a look (`isIdle` false)
 *  stay rows; every other open one of that Source in the project folds into the idle line, the
 *  ones the list's cap left out included, so the line counts them all. */
export function tray<T extends SpunRow>(listed: readonly T[], project: readonly T[], src: string, isIdle: (s: T) => boolean) {
  const seen = new Set(listed.map((s) => s.id));
  const all = [...listed, ...project.filter((s) => !seen.has(s.id) && s.spun_from?.session === src && s.lifecycle == null)];
  return { shown: all.filter((s) => seen.has(s.id) && !isIdle(s)), idle: all.filter((s) => !seen.has(s.id) || isIdle(s)) };
}

/** The spin-offs a Follow turn covers, as bridge/spinoff_follow.py `prompt` lists them: each
 *  entry's “title”, then its whole session id. A title that starts with its ticket number
 *  (“#71: …”) is called by it. Prompts from before whole ids (8 hex) name nobody to open. */
export function followed(prompt: string): { id: string; label: string }[] {
  return [...prompt.matchAll(/^\d+\. “(.*?)” in .*\n {3}session ([0-9a-f-]{32,36})\b/gm)]
    .map(([, title, id]) => ({ id, label: /^#\d+/.exec(title)?.[0] ?? title }));
}
