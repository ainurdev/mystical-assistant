/**
 * Project docs for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `withDocs(specs)` gives Studio two chats, one of
 * them in a worktree, before a world is made. `addDocs(world)` then stands in front of each desktop's
 * `handle`: who is let in and every fault of `world.lose` stay the mock desktop's own. Run it after
 * contract/projects' `addProjects`, whose checkouts it then uses; alone it has its own.
 * projectDocs.check.ts holds these answers to answers.json, which the real handlers wrote.
 */
import type { DesktopSpec, MockDesktop, Reply } from "../mock/desktop.ts";
import { DEMO_PAIRING, demoDesktops, IDS, type DemoName } from "../mock/fixtures.ts";
import { createMockWorld, type MockWorld, type MockWorldOptions } from "../mock/world.ts";

type Body = Record<string, unknown>;
interface MockPageRow { id: string; title: string; group: string; summary: string; sources: string[]; written_at?: number; text?: string; changed?: string[] }
export interface MockShelf { files: Record<string, { text: string; at: number }>; wiki: { title: string; folder: string; pages: MockPageRow[] } | null; comments: Body[] }
interface Tree { path: string; branch: string; head: string; detached: boolean; is_main: boolean; rel: string | null }

const BASE = "/home/you/work", T0 = Date.UTC(2026, 11, 25, 8) / 1000, DAY = 86400, id = (n: number) => n.toString(16).padStart(32, "e");
export const DOC_CHATS = { main: id(1), worktree: id(2) } as const;
export const DOCS_TREE = `${BASE}/.worktrees/shop/wt-checkout`;
const VIEW = { type: "data", view: "table", title: "What a basket allows", caption: "", source: "", as_of: "2026-12-25", columns: [{ key: "rule", label: "Rule", type: "text", currency: "" }, { key: "limit", label: "Limit", type: "text", currency: "" }], rows: [{ rule: "Different things", limit: "10" }, { rule: "Pieces of one thing", limit: "99" }], totals: {} };

const README = `# Sample shop

A small shop, made up for this mock. It has a basket, a till and *very few* rules.

[![Build passing](https://example.com/badge.svg)](https://example.com/build) ![The shop front](docs/front.png)

## Start

1. Install the tools, as [Getting set up](docs/guides/setup.md) says.
2. Run \`make shop\`.
   It takes a minute the first time.
3. Open the [basket rules](docs/specs/2026-11-02-basket.md#limits).

## Where things are

| Folder | What is in it | Tests |
| --- | --- | :-: |
| \`src/basket\` | The basket and its rules | yes |
| \`src/till\` | Paying, **never** with real cards | yes |

> The till is a pretend one. It keeps no money and no cards.

- [x] Baskets
- [ ] Refunds
  - by hand until then

\`\`\`sh
make shop   # http://localhost:5173
\`\`\`

<details><summary>Older notes</summary>They stay as text here.</details>

See also [the till's code](src/till/pay.py), [Start](#start) and https://example.com/shop.
`;
const FILES: MockShelf["files"] = {
  "README.md": { text: README, at: T0 - 2 * DAY },
  "docs/guides/setup.md": { text: "---\ntitle: Getting set up\n---\n\nInstall **the** [tools](../tools.md) first.\nThen run it.\n\n## Next\n\nThen run it.\n\nBack to the [README](../../README.md).\n", at: T0 - 12 * DAY },
  "docs/specs/2026-11-02-basket.md": { text: "# Basket rules\n\nDate: 2026-11-02\n\nA basket keeps ten things, and says so before the eleventh.\n\n## Limits\n\nTen different things. Of one thing, 99 pieces.\n", at: T0 - 3 * DAY },
  "docs/plans/refunds.md": { text: "# Refunds\n\nFirst by hand, then with a button.\n", at: T0 - DAY },
  "docs/adr/0002-one-till.md": { text: "# One till\n\nThere is one till, so two people can't pay for one basket.\n", at: T0 - 90 * DAY },
  "docs/adr/0010-no-cards.md": { text: "# No cards\n\nThe shop never sees a card.\n", at: T0 - 60 * DAY },
  "CHANGELOG.md": { text: "# Changelog\n\n## 1.1\n\n- Baskets keep ten things.\n", at: T0 - 5 * DAY },
  "docs/fa/kitab.md": { text: "# کتاب‌ها\n\nسبد خرید ده چیز را نگه می‌دارد.\n", at: T0 - 20 * DAY },
};
const WIKI: MockShelf["wiki"] = { title: "Sample shop", folder: ".mystical/wiki", pages: [
  { id: "how-orders-flow", title: "How an order flows", group: "Core", summary: "From basket to door", sources: ["src/basket/rules.py"], written_at: T0 - 6 * DAY, changed: ["src/basket/rules.py"],
    text: `# How an order flows\n\nA basket becomes an order when it is paid.\n\n\`\`\`mermaid\nflowchart LR\n  A[Basket] --> B{Paid?}\n  B -- yes --> C[Order]\n  B -- no --> A\n\`\`\`\n\n\`\`\`view\n${JSON.stringify(VIEW)}\n\`\`\`\n\nWhat comes [first](setup.md).\n` },
  { id: "the-till", title: "The till", group: "Core", summary: "Paying, and what can go wrong", sources: ["src/till/pay.py"], written_at: T0 - 4 * DAY, changed: [], text: "# The till\n\nIt adds up, and it waits.\n" },
  { id: "setup", title: "Setting it up", group: "Start", summary: "", sources: [] }] };
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
export const demoShelf = (): MockShelf => copy({ files: FILES, wiki: WIKI, comments: [
  { id: "c00000000001", doc: "path:README.md", text: "Say which make it needs.", quote: "Run make shop. It takes a minute the first time.", at: T0 - DAY, sent: [{ to: "u-1", name: "Sam", at: T0 - DAY }] },
  { id: "c00000000002", doc: "path:docs/old.md", text: "Can this go?", quote: "", at: T0 - 9 * DAY, sent: [] }] });

export function withDocs(specs: DesktopSpec[]): DesktopSpec[] {
  const chat = (cid: string, title: string, branch: string): DesktopSpec["chats"][number] => ({ chat: { id: cid, title, project: "/shop", origin: "dashboard", created: T0 - 900, updated: T0 - 600, asked: T0 - 900, archived: 0, branch, agent: "claude",
    account: "", profile_id: null, node: "", missing: false, model: null, permission_mode: "auto", effort: null }, turns: [], events: [] });
  specs.find((d) => d.id === IDS.studio)?.chats.push(chat(DOC_CHATS.main, "Tidy the docs", "main"), chat(DOC_CHATS.worktree, "Checkout page", "wt/checkout"));
  return specs;
}

const ok = (body: object): Reply => ({ status: 200, body }), no = (status: number, error: string): Reply => ({ status, body: { error } });
const SUBS = ["chat/docs", "chat/doc-read", "chat/doc-comments"], IS_DOC = /\.(md|mdx|markdown)$/i, LIMIT = 400 * 1024;
const slug = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "page";
const NAMED = /^(readme|contributing|architecture|changelog|design|security|development|install|usage|faq|glossary|claude|agents|roadmap)[\w.-]*\.(md|mdx|markdown)$/i;

/** project_docs.head: the title and first paragraph of a document's top. */
function head(text: string): { title: string; summary: string } {
  const bare = (s: string) => s.replace(/(\*\*|__|`|\*(?=\S)|(?<=\S)\*|\[([^\]]*)\]\([^)]*\))/g, (_m, _a, name: string | undefined) => name ?? "").split(/\s+/).filter(Boolean).join(" ");
  const lines = text.slice(0, 6144).split("\n"), para: string[] = [];
  let title = "", i = 0, fence = false;
  if (lines[0]?.trim() === "---") for (let j = 1; j < Math.min(lines.length, 40); j++) { const t = lines[j]!.trim(), m = /^title:\s*["']?(.+?)["']?\s*$/i.exec(t); if (t === "---") { i = j + 1; break; } if (m && !title) title = bare(m[1]!); }
  for (const l of lines.slice(i)) {
    const t = l.trim(), h = /^#\s+(.+?)\s*#*\s*$/.exec(t);
    if (/^(```|~~~)/.test(t)) { fence = !fence; continue; }
    if (fence) continue;
    if (h && !title) { title = bare(h[1]!); continue; }
    if (!t || /^(#|\||>|<|!\[|- \[|---|===|[-*+]\s|\d+\.\s)/.test(t) || (!para.length && /^\**(date|status|branch|author|version)\**:\**\s/i.test(t))) { if (para.length) break; continue; }
    para.push(t);
  }
  const s = bare(para.join(" ")), cut = s.slice(0, 219), gap = cut.lastIndexOf(" ");
  return { title: title.slice(0, 140), summary: s.length > 220 ? `${gap > 0 ? cut.slice(0, gap) : cut}…` : s };
}

export class MockDocs {
  /** By the main checkout's folder: a chat in a worktree has the same one. */
  readonly shelves = new Map<string, MockShelf>();
  /** Chat → the folder it works in, where it isn't the project's own. */
  readonly cwd = new Map<string, string>([[DOC_CHATS.worktree, DOCS_TREE]]);
  /** Every change of comments that was done, lost replies too. */
  readonly writes: string[] = [];
  /** Branch of the main checkout, when `addProjects` isn't there to say. */
  branch = "main";
  private made = 0;
  private readonly soon: { sub: string; act: () => void }[] = [];

  constructor(desktop: MockDesktop, now: () => number) {
    const inner = desktop.handle.bind(desktop);
    this.shelves.set(`${BASE}/shop`, demoShelf());
    desktop.handle = (from, method, path, sent) => {
      const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", ""), body = (sent ?? {}) as Body;
      const got = inner(from, method, path, sent);
      const i = this.soon.findIndex((s) => s.sub === sub);
      if (method === "GET" && /^sessions\/[^/]+$/.test(sub) && got.status === 200) {
        const b = got.body as { session: Body & { id: string; project: string; cwd?: string } };
        return ok({ ...b, session: { ...b.session, cwd: this.cwd.get(b.session.id) ?? b.session.cwd ?? `${BASE}${b.session.project}` } });
      }
      const mine = method === "GET" ? sub === "git/worktrees" : SUBS.includes(sub);
      if (got.status !== 501 || !mine) return got;
      const level = desktop.device!.level, refused = no(403, `this device's access (${level}) doesn't include that`);
      if (method === "GET") {
        const project = decodeURIComponent(/(?:^|&)project=([^&]*)/.exec(search)?.[1] ?? "");
        return level === "run" ? refused : desktop.spec.projects.includes(project) ? ok({ worktrees: this.trees(project), merged: [] }) : no(400, "invalid project");
      }
      if (level !== "admin") return refused;
      if (desktop.lacks.has("docs")) return no(404, "not found");
      if (!desktop.experimental) return no(409, "The experimental features are off. Turn them on in Settings.");
      const page = desktop.handle(from, "GET", `/node/api/sessions/${String(body.session_id)}?tail=1`, undefined);
      if (page.status !== 200) return no(404, "not found");
      const { cwd, project } = (page.body as { session: { cwd: string; project: string } }).session, trees = (desktop.handle(from, "GET", `/node/api/git/worktrees?project=${encodeURIComponent(project)}`, undefined).body as { worktrees?: Tree[] }).worktrees ?? [];
      if (cwd.endsWith("/gone")) return no(400, "This chat has no project folder.");
      if (i >= 0) this.soon.splice(i, 1)[0]!.act();
      const root = trees.find((t) => t.is_main)?.path ?? cwd;
      return sub === "chat/docs" ? ok(this.list(root)) : sub === "chat/doc-read" ? this.read(root, body) : this.change(root, body, now() / 1000);
    };
  }

  // ── At the desktop ─────────────────────────────────────────────────────────

  shelf(root = `${BASE}/shop`): MockShelf { let s = this.shelves.get(root); if (!s) this.shelves.set(root, s = { files: {}, wiki: null, comments: [] }); return s; }
  /** Somebody, or an agent, writes a document. */
  writeThere(path: string, text: string, at = T0): void { this.shelf().files[path] = { text, at }; }
  removeThere(path: string): void { delete this.shelf().files[path]; }
  /** A file a page is about changes. */
  touchThere(source: string): void { for (const p of this.shelf().wiki?.pages ?? []) if (p.sources.includes(source) && !p.changed?.includes(source)) p.changed = [...(p.changed ?? []), source]; }
  /** Once, right after the next request to this route was let in and before it is answered. */
  before(sub: "chat/docs" | "chat/doc-read" | "chat/doc-comments", act: () => void): void { this.soon.push({ sub, act }); }

  // ── The routes ─────────────────────────────────────────────────────────────

  private trees(project: string): Tree[] {
    const at = (path: string, branch: string, is_main: boolean): Tree => ({ path, branch, head: "0000000000", detached: false, is_main, rel: path.slice(BASE.length) });
    return [at(`${BASE}${project}`, this.branch, true), ...(project === "/shop" ? [at(DOCS_TREE, "wt/checkout", false)] : [])];
  }
  private list(root: string): object {
    const { files, wiki } = this.shelf(root), depth = (s: string) => s.split("/").length - (s ? 0 : 1), cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    const found = Object.keys(files).map((path) => ({ path, name: path.slice(path.lastIndexOf("/") + 1), folder: path.slice(0, Math.max(0, path.lastIndexOf("/"))) }))
      .filter((f) => IS_DOC.test(f.path) && !/(^|\/)\.mystical\//.test(f.path) && !(wiki && f.path.startsWith(`${wiki.folder}/`)) && (/^(docs|doc|documentation)\//i.test(f.path) || (depth(f.folder) <= 2 && NAMED.test(f.name))))
      .sort((a, b) => depth(a.folder) - depth(b.folder) || cmp(a.folder, b.folder) || cmp(a.name.toLowerCase(), b.name.toLowerCase())).slice(0, 300)
      .map((f) => ({ ...f, ...head(files[f.path]!.text), changed_at: files[f.path]!.at }));
    return { found, generated: wiki && { title: wiki.title, folder: wiki.folder, hidden: wiki.folder === ".mystical/wiki",
      pages: wiki.pages.map(({ text, written_at, changed, ...p }) => ({ ...p, written: text !== undefined, written_at: written_at ?? null, changed: text === undefined ? [] : changed ?? [] })) } };
  }
  private read(root: string, body: Body): Reply {
    const { files, wiki } = this.shelf(root), unwritten = no(404, "That page hasn't been written yet.");
    let text: string | undefined;
    if (body.id) {
      const p = wiki?.pages.find((x) => x.id === slug(body.id));
      if (!p) return no(404, "No such page.");
      text = p.text;
    } else {
      const path = String(body.path ?? "");
      if (!IS_DOC.test(path) || path.startsWith("/") || path.split("/").includes("..")) return no(400, "That isn't a document in this project.");
      text = files[path]?.text;
    }
    return text === undefined ? unwritten : ok({ text: text.length > LIMIT ? [...text].slice(0, LIMIT).join("") : text });
  }
  private change(root: string, body: Body, at: number): Reply {
    const shelf = this.shelf(root), is = (x: unknown): x is Body => typeof x === "object" && x !== null && !Array.isArray(x), words = (x: unknown) => String(x || "").trim().slice(0, 4000);
    if (is(body.put)) {
      const { put } = body as { put: Body }, text = words(put.text), path = String(put.path ?? "");
      if (!text) return no(400, "Write something first.");
      if (shelf.comments.length >= 1000) return no(400, "This project has 1000 comments already: remove some first.");
      if (!put.page && (!IS_DOC.test(path) || path.startsWith(".."))) return no(400, "A comment goes on a document of this project.");
      shelf.comments.push({ id: `m${(++this.made).toString().padStart(11, "0")}`, doc: put.page ? `page:${slug(put.page)}` : `path:${path}`, text, quote: String(put.quote ?? "").split(/\s+/).filter(Boolean).join(" ").slice(0, 300), at, sent: [] });
      this.writes.push("put");
    } else if (is(body.edit)) {
      const e = body.edit, text = words(e.text), hit = shelf.comments.find((c) => c.id === e.id);
      if (!text) return no(400, "A comment can't be empty: remove it instead.");
      if (!hit) return no(400, "That comment is gone.");
      Object.assign(hit, { text, edited: at });
      this.writes.push("edit");
    } else if (body.drop) {
      shelf.comments = shelf.comments.filter((c) => c.id !== body.drop);
      this.writes.push("drop");
    }
    return ok({ comments: copy(shelf.comments) });
  }
}

/** By desktop. Its Experimental switch is turned on for Studio, or there would be nothing to see. */
export function addDocs(world: MockWorld, now: () => number = Date.now): Map<string, MockDocs> {
  world.desktop(IDS.studio).experimental = true;
  return new Map([...world.desktops].map(([key, d]) => [key, new MockDocs(d, now)]));
}
export function createDocsDemo(o: MockWorldOptions = {}): { world: MockWorld; docs: Map<string, MockDocs> } {
  const world = createMockWorld(withDocs(demoDesktops()), o);
  for (const name of Object.keys(DEMO_PAIRING) as DemoName[]) if (name !== "tower") world.pairNow(IDS[name], DEMO_PAIRING[name].grant);
  return { world, docs: addDocs(world, o.clock?.now) };
}
