// Run: node --experimental-strip-types src/lib/docshelf.check.ts  (from web/)
//
// The Docs tab's shelves: what a document is for, the name it's shown by,
// the order inside a shelf, and search across all of them.
import { docsOf, readable, search, sections, shelfOf, shelvesIn, type FoundDoc } from "./docshelf.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const eq = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);

eq(["README.md", "docs/adr/0008-tabs.md", "docs/superpowers/specs/main-area-tabs.md", "docs/superpowers/plans/x.md",
    "docs/changes/2026-11.md", "CHANGELOG.md", "docs/releases/v2.md", "GLOSSARY.md", "CODING_STANDARDS.md", "docs/notes/misc.md", "docs/guides/setup.md"].map(shelfOf),
  ["guides", "decisions", "specs", "plans", "changes", "changes", "releases", "guides", "guides", "other", "guides"],
  "a document's shelf comes from its folder and its name");

eq([readable("README.md"), readable("CODING_STANDARDS.md"), readable("2026-11-02-tab-strip.md"), readable("main_area-tabs.mdx")],
  ["README", "CODING STANDARDS", "Tab strip", "Main area tabs"], "a file name is made readable: no date, no extension, words");

const now = 1_800_000_000;
const day = 86400;
const found: FoundDoc[] = [
  { path: "docs/specs/old.md", name: "old.md", folder: "docs/specs", title: "Old spec", changed_at: now - 90 * day },
  { path: "docs/specs/new.md", name: "new.md", folder: "docs/specs", title: "", summary: "fresh", changed_at: now - day },
  { path: "docs/specs/mid.md", name: "mid.md", folder: "docs/specs", title: "Mid spec", changed_at: now - 20 * day },
  { path: "docs/adr/0010-b.md", name: "0010-b.md", folder: "docs/adr", title: "ADR 10: B" },
  { path: "docs/adr/0002-a.md", name: "0002-a.md", folder: "docs/adr", title: "ADR 2: A" },
  { path: "docs/guides/README.md", name: "README.md", folder: "docs/guides", title: "Guides index" },
  { path: "README.md", name: "README.md", folder: "", title: "Mystical" },
  { path: "GLOSSARY.md", name: "GLOSSARY.md", folder: "", title: "Glossary" },
];
const docs = docsOf(found, [{ id: "flow", title: "How orders flow", group: "Core", summary: "", sources: [], written: true, changed: [] }], ".mystical/wiki");

eq(docs.find((d) => d.path === "docs/specs/new.md")?.name, "New", "no title: the readable file name");
eq(docs.find((d) => d.shelf === "wiki")?.key, "page:flow", "a generated page is keyed by its id, as comments are");
eq(docs.find((d) => d.shelf === "wiki")?.path, ".mystical/wiki/flow.md", "and has the path it lives at, to send");

eq(sections(docs, "specs", now).map((s) => [s.label, s.docs.map((d) => d.name)]),
  [["This week", ["New"]], ["This month", ["Mid spec"]], ["Earlier", ["Old spec"]]], "specs come newest first, by week, month, earlier");
eq(sections(docs, "decisions", now)[0].docs.map((d) => d.name), ["ADR 2: A", "ADR 10: B"], "decisions in number order, not text order");
eq(sections(docs, "guides", now)[0].docs.map((d) => d.name), ["README", "README", "Glossary"], "the top README leads the guides, then the one in a folder");
eq(["README.md", "GLOSSARY.md", "CLAUDE.md", "coding_standards.md", "setup.md", "readme-old.md"].map((f) => docsOf([{ path: f, name: f, folder: "", title: "My project" }], null)[0].name),
  ["README", "Glossary", "Agent instructions (CLAUDE.md)", "Coding standards", "My project", "My project"], "a well-known guide goes by what it is, anything else by its heading");
eq(sections(docs, "wiki", now).map((s) => s.label), ["Core"], "the wiki keeps its own groups");

eq(shelvesIn(docs).map((s) => `${s.id}:${s.count}`), ["wiki:1", "guides:3", "specs:3", "decisions:2"], "only shelves with something on them, counted");

eq(search(docs, "spec").map((d) => d.name), ["Mid spec", "Old spec", "New"], "search: name hits first, then the rest (a folder match)");
eq(search(docs, "orders flow").map((d) => d.name), ["How orders flow"], "every word has to match");
eq(search(docs, "  "), [], "an empty search finds nothing");
