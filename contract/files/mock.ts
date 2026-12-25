/**
 * Files for the mock desktops of contract/mock, with the real desktop's own traps.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addFiles(world)` stands in front of each
 * desktop's `handle`, so contract/mock stays as it is: who is let in and every fault of
 * `world.lose` are the mock desktop's own. files.check.ts holds these answers to answers.json,
 * which the real handlers wrote. One that matters most: a branch with no worktree answers from the
 * main checkout, without a word.
 *
 * `saves` makes a desktop pretend to have the save of shared/files/proposed.ts. No real one has
 * it. Without it files/save is a 404, as it is today. files/write isn't modelled: nothing in the
 * app may call it.
 *
 * The worktrees are those of contract/projects' mock when `addProjects` ran on the world first,
 * else the ones given here.
 */
import { FILE_SAVE, type FileSave } from "../../shared/files/proposed.ts";
import { FILE_ROUTES, HITS_MAX, type PlacesWire } from "../../shared/files/wire.ts";
import type { Level } from "../../shared/node/wire.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { createDemoWorld, IDS, type DemoName } from "../mock/fixtures.ts";
import type { MockWorld, MockWorldOptions } from "../mock/world.ts";

const BASE = "/home/you/work";
const LEVELS: Level[] = ["run", "work", "admin"];
export type MockFile =
  | { text: string }
  /** What bytes that aren't UTF-8 look like once they are read. */
  | { bytes: number; mime?: string; base64?: string }
  /** Over the desktop's limit. */
  | { large: number }
  /** A link: to a path in the checkout, or null for one that leaves it. */
  | { to: string | null };
export type MockFiles = Record<string, MockFile | string>;
export type MockPlace = PlacesWire["worktrees"][number];
export interface FilesSpec {
  /** Project key → its checkouts, the main one first. Not used where contract/projects lists them. */
  places?: Record<string, MockPlace[]>;
  /** Folder of a checkout → its files. */
  files?: Record<string, MockFiles>;
  ignored?: string[];
  saves?: boolean;
}

export const placeAt = (project: string, branch: string, main = false): MockPlace => {
  const path = main ? `${BASE}${project}` : `${BASE}/.worktrees/${project.split("/").pop()}/${branch.replace(/[^A-Za-z0-9._-]+/g, "-")}`;
  return { path, branch, detached: !branch, is_main: main, rel: path.slice(BASE.length) };
};
const ok = (body: object): Reply => ({ status: 200, body });
const no = (status: number, error: string, why?: string): Reply => ({ status, body: { error, ...(why ? { why } : {}) } });
const size = (s: string): number => { let n = 0; for (const c of s) { const p = c.codePointAt(0)!; n += p < 128 ? 1 : p < 2048 ? 2 : p < 65536 ? 3 : 4; } return n; };
/** Stands for a hash of the bytes. */
export const versionOf = (s: string): string => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return `mock-${(h >>> 0).toString(16)}-${s.length}`; };

export class MockProjectFiles {
  readonly desktop: MockDesktop;
  saves: boolean;
  /** Every save that was done, in order: how a write in the wrong place or a second one would show. */
  readonly saved: FileSave[] = [];
  private readonly places: Map<string, MockPlace[]>;
  private readonly files: Map<string, Map<string, MockFile>>;
  private readonly ignored: string[];
  private readonly soon: { sub: string; act: () => void }[] = [];
  private readonly inner: MockDesktop["handle"];

  constructor(desktop: MockDesktop, spec: FilesSpec) {
    this.desktop = desktop;
    this.saves = spec.saves ?? false;
    this.ignored = spec.ignored ?? [];
    this.places = new Map(Object.entries(spec.places ?? {}).map(([k, v]) => [k, v.map((p) => ({ ...p }))]));
    this.files = new Map(Object.entries(spec.files ?? {}).map(([k, v]) => [k, new Map(Object.entries(v).map(([p, f]) => [p, typeof f === "string" ? { text: f } : f]))]));
    this.inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", "");
      const got = this.inner(from, method, path, sent);
      if (bare === "/node/info" && got.status === 200 && this.saves) {
        const b = got.body as { features?: string[] };
        return ok({ ...b, features: [...(b.features ?? []), FILE_SAVE] });
      }
      if (got.status !== 501) return got;
      const need = method === "POST" && sub.startsWith("files/") ? "work" : FILE_ROUTES.find((r) => r.method === method && r.path === sub)?.level;
      if (!need) return got;
      const level = desktop.device!.level;
      if (LEVELS.indexOf(level) < LEVELS.indexOf(need)) return no(403, `this device's access (${level}) doesn't include that`);
      if (desktop.lacks.has(sub.split("/")[0]!)) return no(404, "not found");
      const i = this.soon.findIndex((s) => s.sub === sub);
      if (i >= 0) this.soon.splice(i, 1)[0]!.act();
      const q = (k: string) => { const m = search.split("&").find((p) => p.startsWith(`${k}=`)); return m ? decodeURIComponent(m.slice(k.length + 1)) : ""; };
      return method === "GET" ? this.answer(from, sub, q) : sub === "files/save" && this.saves ? this.save(from, sent as FileSave) : no(404, "not found");
    };
  }

  // ── At the desktop ─────────────────────────────────────────────────────────

  /** Someone, or an agent, writes a file there. */
  writeThere(folder: string, path: string, file: MockFile | string): void {
    if (!this.files.has(folder)) this.files.set(folder, new Map());
    this.files.get(folder)!.set(path, typeof file === "string" ? { text: file } : file);
  }
  deleteThere(folder: string, path: string): void { this.files.get(folder)?.delete(path); }
  textThere(folder: string, path: string): string | null { const f = this.files.get(folder)?.get(path); return f && "text" in f ? f.text : null; }
  /** Its worktree goes. Only for places given here. */
  removePlace(project: string, branch: string): void { this.places.set(project, (this.places.get(project) ?? []).filter((p) => p.branch !== branch)); }
  /** Somebody checks out another branch in that folder. */
  switchBranch(folder: string, branch: string): void { for (const p of [...this.places.values()].flat()) if (p.path === folder) { p.branch = branch; p.detached = !branch; } }
  /** Once, right before the next request to this route is answered: what a race looks like. */
  before(sub: string, act: () => void): void { this.soon.push({ sub, act }); }

  // ── The routes ─────────────────────────────────────────────────────────────

  private listOf(from: Parameters<MockDesktop["handle"]>[0], project: string): MockPlace[] {
    const got = this.inner(from, "GET", `/node/api/git/worktrees?project=${encodeURIComponent(project)}`, undefined);
    return got.status === 200 ? (got.body as PlacesWire).worktrees : this.places.get(project) ?? [];
  }
  /** server.py _worktree_cwd: the branch's worktree, else the project's own folder. */
  private folderFor(from: Parameters<MockDesktop["handle"]>[0], project: string, branch: string): string {
    return (branch && this.listOf(from, project).find((p) => p.branch === branch && p.rel !== null)?.path) || `${BASE}${project}`;
  }
  private answer(from: Parameters<MockDesktop["handle"]>[0], sub: string, q: (k: string) => string): Reply {
    const project = q("project");
    if (!this.desktop.spec.projects.includes(project)) return no(400, "invalid project");
    if (sub === "git/worktrees") return ok({ worktrees: this.listOf(from, project), merged: [] });
    const root = this.folderFor(from, project, q("branch")), files = this.files.get(root) ?? new Map<string, MockFile>();
    const hidden = (p: string) => this.ignored.some((x) => (x.endsWith("/") ? p.startsWith(x) : p === x));
    if (sub === "files/tree") {
      if (q("ignored") === "0") return ok({ files: [...files.keys()].filter((p) => !hidden(p)).sort(), root });
      const dir = q("dir").replace(/^\/+|\/+$/g, "");
      if (/(^|\/)\.\.(\/|$)/.test(dir) || dir.split("/")[0] === ".git") return no(400, "invalid dir");
      const under = [...files.keys()].filter((p) => !dir || p.startsWith(`${dir}/`)).map((p) => p.slice(dir ? dir.length + 1 : 0).split("/"));
      const names = (some: string[][]) => [...new Set(some.map((s) => s[0]!))].sort();
      return ok({ dirs: names(under.filter((s) => s.length > 1)), leaves: names(under.filter((s) => s.length === 1)), dir, ignored: this.ignored.filter((x) => [...files.keys()].some((p) => p === x || p.startsWith(x))), root });
    }
    if (sub === "files/grep") {
      const words = q("q").toLowerCase(), hits: { path: string; line: number; text: string }[] = [];
      for (const [path, f] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
        if ("text" in f && !hidden(path)) hits.push(...f.text.split("\n").map((text, i) => ({ path, line: i + 1, text: text.trim().slice(0, 200) })).filter((h) => h.text.toLowerCase().includes(words)).slice(0, 20));
      }
      return ok({ hits: hits.slice(0, HITS_MAX) });
    }
    let path = q("path"), f = files.get(path);
    if (/(^|\/)\.\.(\/|$)/.test(path) || (f && "to" in f && f.to === null)) return ok({ ok: false, error: "path escapes workspace" });
    if (f && "to" in f) { path = f.to!; f = files.get(path); }
    if (!f || "to" in f) return ok({ ok: false, error: "not a file" });
    const text = "text" in f ? f.text : "", base = { ok: true, path, content: text, binary: "bytes" in f, too_large: "large" in f, size: "text" in f ? size(text) : "bytes" in f ? f.bytes : f.large, indent: "  ", tab_size: 2, trim_trailing_whitespace: true, insert_final_newline: true, formatter: false };
    const branch = this.listOf(from, project).find((p) => p.path === root)?.branch ?? "";
    return ok({ ...base, ...("bytes" in f && f.mime ? { mime: f.mime, media: `data:${f.mime};base64,${f.base64 ?? ""}` } : {}), ...(this.saves && "text" in f ? { root, branch, version: versionOf(text) } : {}) });
  }

  /** The proposed one, checked in the order proposed.ts gives. */
  private save(from: Parameters<MockDesktop["handle"]>[0], b: FileSave): Reply {
    if (!this.desktop.spec.projects.includes(b.project)) return no(400, "invalid project");
    const at = this.listOf(from, b.project).find((p) => p.path === b.root);
    if (!at || at.rel === null || at.branch !== b.branch) return no(409, "that checkout isn't there, or is on another branch", "checkout");
    const f = this.files.get(b.root)?.get(b.path);
    if (!f || !("text" in f) || b.path.split("/")[0] === ".git") return no(409, "That file isn't there any more.", "file");
    if (versionOf(f.text) !== b.base) return no(409, "that file has changed", "version");
    f.text = b.content;
    this.saved.push({ ...b });
    return ok({ ok: true, root: b.root, branch: b.branch, path: b.path, version: versionOf(b.content), size: size(b.content) });
  }
}

/** Gives every desktop of a mock world its files. Call it once, after `addProjects` where that is used. */
export function addFiles(world: MockWorld, specs: Record<string, FilesSpec> = {}): ReadonlyMap<string, MockProjectFiles> {
  return new Map([...world.desktops].map(([id, d]) => [id, new MockProjectFiles(d, specs[id] ?? {
    places: Object.fromEntries(d.spec.projects.map((p) => [p, [placeAt(p, "main", true)]])),
    files: Object.fromEntries(d.spec.projects.map((p) => [`${BASE}${p}`, { "README.md": `# ${p.slice(1)}\n` }])),
  })]));
}

const PICTURE = "iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAAh0lEQVR42u3aMQ0AIAwEwJpCFQO20IEkFFRDR8olP3/SGz+Ne2YpY+1SXu8PQIAAAQIECBAgQIAAAQIECBCgZkC/HVztBwQIECBAgAABAgQIECBAgAAB6gZkMLMoAgIECBAgQIAAAQIECBAgQID8BxnMLIqAAAECBAgQIECAAAECBAgQoLZACY64BmjkXWgZAAAAAElFTkSuQmCC";
const basket = (note: string): string => `// ${note}
import { round } from "./rules/round";

export interface Row { name: string; price: number; count: number }

/** What the basket costs, before delivery. */
export function total(rows: Row[]): number {
  let sum = 0;
  for (const row of rows) {
    sum += row.price * row.count;
  }
  return round(sum);
}
`;
const shop = (note: string): MockFiles => ({
  "README.md": "# Shop\n\nAn invented shop to try the phone app with.\n",
  "package.json": "{\n  \"name\": \"shop\",\n  \"private\": true\n}\n",
  "src/basket.ts": basket(note),
  "src/rules/round.ts": "export const round = (n: number): number => Math.round(n * 100) / 100;\n",
  "src/rules/stock.ts": `${Array.from({ length: 400 }, (_, i) => `export const stock${i + 1} = ${i * 3};`).join("\n")}\nexport const lastRow = stock400;\n`,
  "src/pages/checkout/steps/address/forms/delivery-address-for-another-country.ts": "export const countries = [\"NL\", \"BE\", \"IR\"];\n",
  "assets/tiles.png": { bytes: 200, mime: "image/png", base64: PICTURE },
  "assets/tour.mp4": { bytes: 5200, mime: "video/mp4", base64: "AAAA" },
  "assets/shop.svg": "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>\n",
  "public/index.html": "<!doctype html>\n<script>document.title = \"it ran\"</script>\n",
  "data/export.csv": { large: 48_000_000 },
  "data/cache.bin": { bytes: 9100 },
  "data/old-names.txt": "caf�\nna�ve\n",
  "notes/windows.txt": "one\r\ntwo\r\nthree\r\n",
  "basket-link.ts": { to: "src/basket.ts" },
  "elsewhere.txt": { to: null },
  ".env": "SAMPLE=1\n",
});

/** Studio and Laptop both have "/shop" with "wt/checkout": two repositories that only share their names. */
export function demoFiles(o: { saves?: boolean } = {}): Record<string, FilesSpec> {
  const main = placeAt("/shop", "main", true), wt = placeAt("/shop", "wt/checkout"), fix = placeAt("/shop", "fix/rounding"), loose = { ...placeAt("/shop", "old-tag"), branch: "", detached: true };
  const notes = placeAt("/notes", "main", true), weather = placeAt("/labs/weather", "main", true);
  return {
    [IDS.studio]: {
      saves: o.saves, ignored: [".env"], places: { "/shop": [main, wt, fix, loose], "/notes": [notes], "/labs/weather": [weather] },
      files: { [main.path]: shop("Studio, main checkout"), [wt.path]: shop("Studio, wt/checkout"), [fix.path]: shop("Studio, fix/rounding"), [notes.path]: { "today.md": "Nothing yet.\n" }, [weather.path]: { "README.md": "# Weather\n" } },
    },
    [IDS.laptop]: { ignored: [".env"], places: { "/shop": [main, wt] }, files: { [main.path]: shop("Laptop, main checkout"), [wt.path]: shop("Laptop, wt/checkout") } },
  };
}

/** `createDemoWorld` with files. `saves`: Studio alone pretends to have the proposed save. */
export function createFilesDemo(o: MockWorldOptions & { paired?: DemoName[]; saves?: boolean } = {}): { world: MockWorld; files: ReadonlyMap<string, MockProjectFiles> } {
  const world = createDemoWorld(o);
  return { world, files: addFiles(world, demoFiles(o)) };
}
