/* The Docs tab's shelves (components/DocsPanel.tsx): a project's documents
 * sorted by what they are for, each shown by the name a person would give it.
 *
 * What a document is for is read off where it sits and what it's called —
 * docs/adr is a decision, a specs folder holds specs, README and CONTRIBUTING
 * are where you start — because that is how projects already file them; a
 * page the agent generated lives on the Wiki shelf, in its own groups. Its
 * name is its first heading (bridge/project_docs.head), else the file's name
 * made readable: no date prefix, no extension, words not dashes.
 *
 * Inside a shelf, what changes often (specs, plans, changes, releases) comes
 * newest first under This week / This month / Earlier; what you look things up
 * in (guides, decisions, the rest) is in order, by name or number. Pure, so
 * docshelf.check.ts runs it without a page. */
import type { DocPage } from "./docparts";

export type Shelf = "wiki" | "guides" | "specs" | "plans" | "decisions" | "changes" | "releases" | "other";
export const SHELVES: { id: Shelf; label: string; hint: string }[] = [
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

export type FoundDoc = { path: string; name: string; folder: string; title?: string; summary?: string; changed_at?: number | null };
export type Doc = {
  /** The comment key, as the bridge files it (project_docs._doc_key). */
  key: string;
  shelf: Shelf;
  name: string;
  /** The file's own name and folder, for the second line. */
  file: string;
  folder: string;
  summary: string;
  at: number | null;
  /** Generated pages: their group, whether they're written, the files that changed since. */
  group?: string;
  page?: DocPage;
  path?: string;
};

const GUIDE = /^(readme|contributing|glossary|architecture|claude|agents|coding[_-]standards|development|install|usage|faq|security|design|style[_-]?guide|getting[_-]started|onboarding)\b/i;

export function shelfOf(path: string): Shelf {
  const low = path.toLowerCase();
  const parts = low.split("/");
  const base = parts[parts.length - 1];
  const dirs = parts.slice(0, -1);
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

const DATE_PREFIX = /^\d{4}-\d{2}-\d{2}[-_ ]?/;
/** A file name made readable: README.md stays README, 2026-11-02-tab-strip.md is "Tab strip". */
export function readable(name: string): string {
  const stem = name.replace(/\.(md|mdx|markdown)$/i, "");
  if (/^[A-Z0-9_]+$/.test(stem)) return stem.replace(/_/g, " ");
  const words = stem.replace(DATE_PREFIX, "").replace(/[-_]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : stem;
}

/** A well-known guide goes by what it is (GLOSSARY.md is "Glossary"), not its heading, which is
 *  usually the project's name. */
const KNOWN: Record<string, string> = { readme: "README", claude: "Agent instructions (CLAUDE.md)", agents: "Agent instructions (AGENTS.md)",
  coding_standards: "Coding standards", "coding-standards": "Coding standards", code_of_conduct: "Code of conduct", "code-of-conduct": "Code of conduct" };
export function knownName(file: string): string | null {
  const stem = file.replace(/\.(md|mdx|markdown)$/i, "").toLowerCase();
  if (KNOWN[stem]) return KNOWN[stem];
  return GUIDE.test(stem) && !/[-_ ]/.test(stem.replace(/^(coding[-_]standards|style[-_]?guide|getting[-_]started)$/, "x")) ? stem[0].toUpperCase() + stem.slice(1) : null;
}

export function docsOf(found: FoundDoc[], pages: DocPage[] | null, genFolder = ""): Doc[] {
  const out: Doc[] = found.map((f) => ({
    key: `path:${f.path}`, shelf: shelfOf(f.path), name: knownName(f.name) ?? (f.title?.trim() || readable(f.name)), file: f.name, folder: f.folder,
    summary: f.summary ?? "", at: f.changed_at ?? null, path: f.path,
  }));
  for (const p of pages ?? []) {
    out.push({ key: `page:${p.id}`, shelf: "wiki", name: p.title, file: `${p.id}.md`, folder: genFolder, summary: p.summary,
      at: p.written_at ?? null, group: p.group, page: p, path: genFolder ? `${genFolder}/${p.id}.md` : undefined });
  }
  return out;
}

/** Where the number in a name sits ("ADR 0008", "0008-tabs.md"), for decisions in order. */
const numberOf = (d: Doc) => Number((d.file.match(/^(?:adr[-_]?)?(\d+)/i) ?? d.name.match(/(\d+)/))?.[1] ?? NaN);

export type Section = { label: string; docs: Doc[] };

export function sections(docs: Doc[], shelf: Shelf, now = Date.now() / 1000): Section[] {
  const on = docs.filter((d) => d.shelf === shelf);
  if (shelf === "wiki") {
    const groups = new Map<string, Doc[]>();
    for (const d of on) { const g = d.group ?? ""; groups.set(g, [...(groups.get(g) ?? []), d]); }
    return [...groups].map(([label, list]) => ({ label, docs: list }));
  }
  if (BY_DATE.has(shelf)) {
    const sorted = [...on].sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || a.name.localeCompare(b.name));
    const week = now - 7 * 86400, month = now - 30 * 86400;
    const parts: Section[] = [
      { label: "This week", docs: sorted.filter((d) => (d.at ?? 0) >= week) },
      { label: "This month", docs: sorted.filter((d) => (d.at ?? 0) < week && (d.at ?? 0) >= month) },
      { label: "Earlier", docs: sorted.filter((d) => (d.at ?? 0) < month) },
    ];
    return parts.filter((p) => p.docs.length);
  }
  if (shelf === "decisions") {
    return [{ label: "", docs: [...on].sort((a, b) => (numberOf(a) || 1e9) - (numberOf(b) || 1e9) || a.name.localeCompare(b.name)) }];
  }
  if (shelf === "guides") {
    // README first, then the rest by name.
    const rank = (d: Doc) => (/^readme/i.test(d.file) ? (d.folder ? 1 : 0) : 2);
    return [{ label: "", docs: [...on].sort((a, b) => rank(a) - rank(b) || a.folder.split("/").length - b.folder.split("/").length || a.name.localeCompare(b.name)) }];
  }
  // Other: by folder, then name.
  const groups = new Map<string, Doc[]>();
  for (const d of [...on].sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name))) groups.set(d.folder, [...(groups.get(d.folder) ?? []), d]);
  return [...groups].map(([label, list]) => ({ label: label || "top level", docs: list }));
}

/** The shelves that hold something, in SHELVES' order, with how many each holds. */
export function shelvesIn(docs: Doc[]): { id: Shelf; label: string; hint: string; count: number }[] {
  return SHELVES.map((s) => ({ ...s, count: docs.filter((d) => d.shelf === s.id).length })).filter((s) => s.count > 0);
}

/** Search across every shelf: every word of the query in the name, the file, the folder or the summary. */
export function search(docs: Doc[], q: string): Doc[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const score = (d: Doc) => {
    const name = d.name.toLowerCase(), rest = `${d.file} ${d.folder} ${d.summary}`.toLowerCase();
    if (!words.every((w) => name.includes(w) || rest.includes(w))) return -1;
    return words.reduce((n, w) => n + (name.startsWith(w) ? 3 : name.includes(w) ? 2 : 1), 0);
  };
  return docs.map((d) => [d, score(d)] as const).filter(([, s]) => s >= 0).sort((a, b) => b[1] - a[1] || (b[0].at ?? 0) - (a[0].at ?? 0)).map(([d]) => d);
}
