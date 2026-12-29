/**
 * Where a document stands: the dashboard's own rules (bridge/dashboard/web/src/lib/docshelf.ts at
 * 89bc66d1), so a document has the same name and shelf on the phone. projectDocs.check.ts holds
 * them to that file where the dashboard is beside it.
 */
import type { DocPage, FoundDoc } from "./wire.ts";

export type Shelf = "wiki" | "guides" | "specs" | "plans" | "decisions" | "changes" | "releases" | "other";
export const SHELVES: readonly { id: Shelf; label: string; hint: string }[] = [
  { id: "wiki", label: "Wiki", hint: "Pages an agent wrote for this project" },
  { id: "guides", label: "Guides", hint: "Where to start: README, contributing, glossary, architecture" },
  { id: "specs", label: "Specs", hint: "What was decided to build" },
  { id: "plans", label: "Plans", hint: "How it was going to be built" },
  { id: "decisions", label: "Decisions", hint: "Decision records (ADRs)" },
  { id: "changes", label: "Changes", hint: "Change notes and the changelog" },
  { id: "releases", label: "Releases", hint: "Release notes" },
  { id: "other", label: "Other", hint: "Everything else in the docs folders" },
];
const BY_DATE = new Set<Shelf>(["specs", "plans", "changes", "releases"]);

export interface Doc {
  /** What a comment is filed under. */
  key: string;
  shelf: Shelf;
  name: string; file: string; folder: string; summary: string;
  at: number | null;
  group: string;
  /** Set for a generated page, which is asked for by its id. */
  page: DocPage | null;
  /** From the top of the checkout. */
  path: string;
}

const GUIDE = /^(readme|contributing|glossary|architecture|claude|agents|coding[_-]standards|development|install|usage|faq|security|design|style[_-]?guide|getting[_-]started|onboarding)\b/i;

export function shelfOf(path: string): Shelf {
  const parts = path.toLowerCase().split("/"), base = parts.at(-1)!, dirs = parts.slice(0, -1);
  const has = (...names: string[]) => dirs.some((d) => names.includes(d));
  if (has("adr", "adrs", "decisions", "decision-records", "rfcs", "rfc")) return "decisions";
  if (/^(\d{3,4}|adr)[-_]/.test(base) && has("architecture")) return "decisions";
  if (has("specs", "spec", "specifications", "prd", "prds")) return "specs";
  if (has("plans", "plan", "roadmap")) return "plans";
  if (has("releases", "release-notes")) return "releases";
  if (has("changes", "changelog", "changelogs") || /^(changelog|changes|history)\b/.test(base)) return "changes";
  if (GUIDE.test(base) || has("guides", "guide", "tutorials", "howto", "how-to")) return "guides";
  return "other";
}

export function readable(name: string): string {
  const stem = name.replace(/\.(md|mdx|markdown)$/i, "");
  if (/^[A-Z0-9_]+$/.test(stem)) return stem.replace(/_/g, " ");
  const words = stem.replace(/^\d{4}-\d{2}-\d{2}[-_ ]?/, "").replace(/[-_]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : stem;
}

const KNOWN: Record<string, string> = { readme: "README", claude: "Agent instructions (CLAUDE.md)", agents: "Agent instructions (AGENTS.md)",
  coding_standards: "Coding standards", "coding-standards": "Coding standards", code_of_conduct: "Code of conduct", "code-of-conduct": "Code of conduct" };
export function knownName(file: string): string | null {
  const stem = file.replace(/\.(md|mdx|markdown)$/i, "").toLowerCase();
  if (Object.hasOwn(KNOWN, stem)) return KNOWN[stem]!;
  return GUIDE.test(stem) && !/[-_ ]/.test(stem.replace(/^(coding[-_]standards|style[-_]?guide|getting[-_]started)$/, "x")) ? stem[0]!.toUpperCase() + stem.slice(1) : null;
}

export function docsOf(found: readonly FoundDoc[], pages: readonly DocPage[], folder: string): Doc[] {
  return [
    ...found.map((f): Doc => ({ key: `path:${f.path}`, shelf: shelfOf(f.path), name: knownName(f.name) ?? (f.title || readable(f.name)), file: f.name, folder: f.folder, summary: f.summary, at: f.changedAt, group: "", page: null, path: f.path })),
    ...pages.map((p): Doc => ({ key: `page:${p.id}`, shelf: "wiki", name: p.title, file: `${p.id}.md`, folder, summary: p.summary, at: p.writtenAt, group: p.group, page: p, path: `${folder}/${p.id}.md` })),
  ];
}

const numberOf = (d: Doc) => Number((d.file.match(/^(?:adr[-_]?)?(\d+)/i) ?? d.name.match(/(\d+)/))?.[1] ?? NaN);
export interface Section { label: string; docs: Doc[] }
const grouped = (docs: Doc[], of: (d: Doc) => string): Section[] => {
  const all = new Map<string, Doc[]>();
  for (const d of docs) { const g = of(d), l = all.get(g); if (l) l.push(d); else all.set(g, [d]); }
  return [...all].map(([label, list]) => ({ label, docs: list }));
};

/** `now` in seconds. */
export function sections(docs: readonly Doc[], shelf: Shelf, now: number): Section[] {
  const on = docs.filter((d) => d.shelf === shelf), byName = (a: Doc, b: Doc) => a.name.localeCompare(b.name);
  if (shelf === "wiki") return grouped(on, (d) => d.group);
  if (BY_DATE.has(shelf)) {
    const week = now - 7 * 86400, month = now - 30 * 86400;
    const age = (d: Doc) => ((d.at ?? 0) >= week ? "This week" : (d.at ?? 0) >= month ? "This month" : "Earlier");
    return grouped(on.sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || byName(a, b)), age);
  }
  if (shelf === "decisions") return grouped(on.sort((a, b) => (numberOf(a) || 1e9) - (numberOf(b) || 1e9) || byName(a, b)), () => "");
  if (shelf === "guides") {
    const rank = (d: Doc) => (/^readme/i.test(d.file) ? (d.folder ? 1 : 0) : 2);
    return grouped(on.sort((a, b) => rank(a) - rank(b) || a.folder.split("/").length - b.folder.split("/").length || byName(a, b)), () => "");
  }
  return grouped(on.sort((a, b) => a.folder.localeCompare(b.folder) || byName(a, b)), (d) => d.folder || "top level");
}
export const shelvesIn = (docs: readonly Doc[]) => SHELVES.map((s) => ({ ...s, count: docs.filter((d) => d.shelf === s.id).length })).filter((s) => s.count > 0);

/** Every word in the name, the file, the folder or the summary. */
export function search(docs: readonly Doc[], q: string): Doc[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const score = (d: Doc) => {
    const name = d.name.toLowerCase(), rest = `${d.file} ${d.folder} ${d.summary}`.toLowerCase();
    return words.every((w) => name.includes(w) || rest.includes(w)) ? words.reduce((n, w) => n + (name.startsWith(w) ? 3 : name.includes(w) ? 2 : 1), 0) : -1;
  };
  return docs.map((d) => [d, score(d)] as const).filter(([, s]) => s >= 0).sort((a, b) => b[1] - a[1] || (b[0].at ?? 0) - (a[0].at ?? 0)).map(([d]) => d);
}
