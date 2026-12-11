// Mirrors bridge/dashboard/web/src/lib/spinfamily.ts (its check covers both: keep them the same).
/** Spin-off families: sessions spun off from one chat's card (bridge/spinoffs.py) sit
 *  together under a ⑂ head naming that chat, in the sidebar and the Mini App, and the chat
 *  header steps through the open ones (.mystical/design-drafts/spinoff-marker, C · FAMILY).
 *
 *  Why not nest them under the source chat, as helpers are: a spin-off is its own session
 *  in its own project, often a different project from its source. Nesting it would hide it
 *  where the work isn't. So a family groups only the rows a list already shows. It never
 *  pulls a row from another project or past the list's cap.
 *
 *  Pure: the sidebar and the header read the same functions, so the head's count and the
 *  header's "n of m" can't disagree. */

export interface SpunRow {
  id: string;
  title?: string | null;
  created?: number;
  lifecycle?: unknown;
  spun_from?: { session: string; title?: string } | null;
}

export interface Source { id: string; title: string; closed: boolean }

/** Who started `s`: the source chat's title as the sessions list has it now, else the title
 *  it had when the spin-off was made, and `closed` when it's gone or put away. */
export function sourceOf(s: SpunRow, all: readonly SpunRow[]): Source | null {
  const id = s.spun_from?.session;
  if (!id) return null;
  const chat = all.find((x) => x.id === id);
  return { id, title: chat?.title || s.spun_from?.title || "a closed chat", closed: !chat || chat.lifecycle != null };
}

export type FamItem<T> = { k: "row"; s: T } | { k: "fam"; src: Source; rows: T[] };

/** `rows` in their order, with each source's spin-offs gathered at its first one's place. */
export function families<T extends SpunRow>(rows: readonly T[], all: readonly SpunRow[]): FamItem<T>[] {
  const out: FamItem<T>[] = [];
  const at = new Map<string, Extract<FamItem<T>, { k: "fam" }>>();
  for (const s of rows) {
    const src = sourceOf(s, all);
    if (!src) { out.push({ k: "row", s }); continue; }
    const f = at.get(src.id);
    if (f) { f.rows.push(s); continue; }
    const nf = { k: "fam" as const, src, rows: [s] };
    at.set(src.id, nf);
    out.push(nf);
  }
  return out;
}

/** The open spin-offs of `s`'s source, oldest first, and where `s` sits among them. */
export function siblings<T extends SpunRow>(s: T, all: readonly T[]): { list: T[]; i: number } {
  const id = s.spun_from?.session;
  if (!id) return { list: [], i: -1 };
  const list = all.filter((x) => x.spun_from?.session === id && (x.lifecycle == null || x.id === s.id))
    .sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
  return { list, i: list.findIndex((x) => x.id === s.id) };
}
