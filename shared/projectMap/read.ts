/**
 * A finished map as data. graphify writes graph.html with its nodes and edges as three lines of
 * JSON (exporters/html.py). Those lines are read here with JSON.parse; the page's script, its
 * styles and the library it would load from the network are never run, drawn or fetched.
 *
 * What is known of the form is graphify 0.9.22's. The bridge installs 0.9.97 and uses any version it
 * finds, and no answer says which one wrote a page. So the form itself decides: every field used here
 * has to be there, with the type and the words it had, or the whole page is refused.
 */
export interface MapItem { id: string; name: string; file: string; /** False: `file` was cleaned to be shown, so it no longer names the file. */ exact: boolean; type: string; part: string; links: number }
export interface MapLink { to: string; out: boolean; relation: string; /** graphify read it in the code; else it inferred it. */ sure: boolean }
export interface MapPart { id: string; name: string; items: number }
export interface CodeMap {
  /** False: too large to draw, so graphify wrote its parts and how they hang together, and no single items. */
  whole: boolean;
  items: ReadonlyMap<string, MapItem>;
  /** Largest first. */
  parts: readonly MapPart[];
  links: ReadonlyMap<string, readonly MapLink[]>;
}

/** Names come from a repository somebody else may have written: no control characters, and none that turn the text around. */
const clean = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "").replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, " ").trim();
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** graphify's own words for how it knows a link. */
const SURE: Record<string, boolean> = { EXTRACTED: true, AGGREGATED: true, INFERRED: false, AMBIGUOUS: false };
const text = (v: unknown): v is string => typeof v === "string";
const isNode = (n: Record<string, unknown>): boolean => text(n.id) && !!n.id && text(n.label) && Number.isInteger(n.community) && text(n.community_name) && text(n.source_file) && text(n.file_type);
const isEdge = (e: Record<string, unknown>): boolean => text(e.from) && text(e.to) && text(e.label) && text(e.confidence) && Object.hasOwn(SURE, e.confidence);
const isPart = (l: Record<string, unknown>): boolean => Number.isInteger(l.cid) && text(l.label) && Number.isInteger(l.count) && (l.count as number) >= 0;

function rows(page: string, name: string): Record<string, unknown>[] | null {
  const mark = `\nconst ${name} = `, at = page.indexOf(mark);
  if (at < 0 || page.indexOf(mark, at + 1) >= 0) return null;
  const from = at + mark.length, end = page.indexOf("\n", from);
  try {
    const got: unknown = JSON.parse(page.slice(from, end < 0 ? undefined : end).trim().replace(/;$/, ""));
    return Array.isArray(got) && got.every(isObject) ? got : null;
  } catch {
    return null;
  }
}

export function readMap(page: string): CodeMap | null {
  const nodes = rows(page, "RAW_NODES"), edges = rows(page, "RAW_EDGES"), legend = rows(page, "LEGEND");
  if (!nodes?.length || !edges || !legend || !nodes.every(isNode) || !edges.every(isEdge) || !legend.every(isPart)) return null;
  const items = new Map<string, MapItem>(), names = new Map<string, string>(), sizes = new Map<string, number>();
  for (const n of nodes) {
    if (!text(n.id) || items.has(n.id)) return null;
    const part = clean(n.community);
    items.set(n.id, { id: n.id, name: clean(n.label) || clean(n.id), file: clean(n.source_file), exact: clean(n.source_file) === n.source_file, type: clean(n.file_type), part, links: 0 });
    names.set(part, clean(n.community_name) || `Community ${part}`);
    sizes.set(part, (sizes.get(part) ?? 0) + 1);
  }
  // The view of a map past graphify's limit: one node for each community, under the community's own number.
  const whole = ![...items.values()].every((i) => i.id === i.part && !i.type && !i.file);
  if (!whole) for (const l of legend) if (typeof l.count === "number" && sizes.has(clean(l.cid))) sizes.set(clean(l.cid), l.count);
  const links = new Map<string, MapLink[]>();
  const add = (at: string, link: MapLink) => { const had = links.get(at); if (had) had.push(link); else links.set(at, [link]); };
  for (const e of edges) {
    if (!text(e.from) || !text(e.to) || !items.has(e.from) || !items.has(e.to)) return null;
    const relation = clean(e.label).replace(/_/g, " ") || "linked", sure = SURE[e.confidence as string] ?? false;
    add(e.from, { to: e.to, out: true, relation, sure });
    if (e.to !== e.from) add(e.to, { to: e.from, out: false, relation, sure });
  }
  for (const [id, item] of items) item.links = links.get(id)?.length ?? 0;
  const parts = [...names].map(([id, name]) => ({ id, name, items: sizes.get(id) ?? 0 })).sort((a, b) => b.items - a.items || a.name.localeCompare(b.name));
  return { whole, items, parts, links };
}

const byLinks = (a: MapItem, b: MapItem): number => b.links - a.links || a.name.localeCompare(b.name);
export const itemsOf = (map: CodeMap, part: string): MapItem[] => [...map.items.values()].filter((i) => i.part === part).sort(byLinks);
/** Items whose name or file has the words, the best linked first. */
export function find(map: CodeMap, words: string): MapItem[] {
  const w = words.trim().toLowerCase();
  return w ? [...map.items.values()].filter((i) => i.name.toLowerCase().includes(w) || i.file.toLowerCase().includes(w)).sort(byLinks) : [];
}
