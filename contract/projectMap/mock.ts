/**
 * An invented desktop with code maps. Development builds and checks only; every name, path and commit
 * is made up. It answers from memory, in the bridge's shapes and words: no server, graphify or network
 * is behind it. It has no build: `states` is set by hand, as if the desktop had made one.
 */
import type { LinkBytes, LinkRequest, LinkResponse, NodeLink } from "../../shared/node/index.ts";
import type { CheckoutLike, MapStateWire, PlaceSource } from "../../shared/projectMap/index.ts";

export const DESK = "node-studio", PROJECT = "/shop", BASE = "/home/sam/projects", ROOT = `${BASE}/shop`, TREE = "/home/sam/worktrees/shop/basket", TREE_KEY = "/../worktrees/shop/basket";
export const HEAD = "a1b2c3d4e5f6", OLD = "0f9e8d7c6b5a", T0 = 1_766_650_000;

export const stateOf = (more: Partial<MapStateWire> = {}): MapStateWire => {
  const s = { available: true, repo_on: true, exists: true, built_commit: HEAD as string | null, built_at: T0 as number | null, head: HEAD.slice(0, 8) as string | null, building: false, ...more };
  return { ...s, stale: !!s.built_commit && !!s.head && !s.built_commit.startsWith(s.head) };      // graphmap.graph_state
};
export const treeAt = (path: string, branch: string | null, more: Partial<CheckoutLike> = {}): CheckoutLike => ({ nodeId: DESK, project: PROJECT, path, branch, head: HEAD, main: path === ROOT, usable: true, ...more });

/** A page as graphify writes one, down to a script this app must never run. */
export function pageOf(nodes: object[], edges: object[], legend: object[]): string {
  const js = (v: unknown) => JSON.stringify(v).replace(/<\//g, "<\\/").replace(/[^\x00-\x7f]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return `<!DOCTYPE html>\n<html><head><script src="https://unpkg.com/mock-never-fetched.js"></script></head><body><script>globalThis.mockPageRan = true;\nconst RAW_NODES = ${js(nodes)};\nconst RAW_EDGES = ${js(edges)};\nconst LEGEND = ${js(legend)};\n</script></body></html>`;
}
const node = (id: string, label: string, file: string, community: number, name: string) => ({ id, label, title: label, community, community_name: name, source_file: file, file_type: "code", degree: 1 });
const edge = (from: string, to: string, label: string, confidence = "EXTRACTED") => ({ from, to, label, confidence });
export const samplePage = (): string => pageOf([
  node("src_basket_ts", "basket.ts", "src/basket.ts", 0, "Basket"), node("src_basket_total", "total()", "src/basket.ts", 0, "Basket"), node("src_basket_addline", "addLine()", "src/basket.ts", 0, "Basket"),
  node("src_tax_ts", "tax.ts", "src/tax.ts", 1, "Tax & rounding"), node("src_tax_ratefor", "rateFor()", "src/tax.ts", 1, "Tax & rounding"),
  node("src_checkout_page", "CheckoutPage", "src/pages/checkout/a-rather-long-folder-name/CheckoutPage.tsx", 2, "Checkout"),
], [
  edge("src_basket_ts", "src_basket_total", "contains"), edge("src_basket_ts", "src_basket_addline", "contains"), edge("src_tax_ts", "src_tax_ratefor", "contains"),
  edge("src_basket_total", "src_tax_ratefor", "calls"), edge("src_checkout_page", "src_basket_total", "calls", "INFERRED"),
], [{ cid: 0, label: "Basket", count: 3 }, { cid: 1, label: "Tax &amp; rounding", count: 2 }, { cid: 2, label: "Checkout", count: 1 }]);
/** One past graphify's limit: its parts only. */
export const bigPage = (): string => pageOf(
  [{ id: "0", label: "Basket", community: 0, community_name: "Basket", source_file: "", file_type: "" }, { id: "1", label: "Tax", community: 1, community_name: "Tax", source_file: "", file_type: "" }],
  [edge("0", "1", "212 cross-community edges", "AGGREGATED")], [{ cid: 0, label: "Basket", count: 4100 }, { cid: 1, label: "Tax", count: 2300 }]);
type Fault = "not_sent" | "no_reply" | LinkResponse;
/** The desktop, its link and #70's reader in one. */
export class MockMaps implements NodeLink, PlaceSource {
  readonly nodeId: string;
  /** Method, path and body of everything that reached the link. */
  readonly sent: string[] = [];
  trees: CheckoutLike[] = [treeAt(ROOT, "main"), treeAt(TREE, "wt/basket"), treeAt("/srv/elsewhere/shop-old", null, { usable: false })];
  states: Record<string, MapStateWire> = { [PROJECT]: stateOf(), [TREE_KEY]: stateOf({ built_commit: OLD }) };
  tool: { installed: boolean; state?: "running" | "error" } = { installed: true };
  pages: Record<string, string> = { [PROJECT]: samplePage(), [TREE_KEY]: bigPage() };
  /** The next request to a path that has this in it ends so. */
  fault: { on: string; as: Fault } | null = null;
  /** Runs after a request was answered and before the app hears it. */
  after: ((path: string) => void) | null = null;
  /** While set, answers wait until `flush`. */
  slow = false;
  private waiting: (() => void)[] = [];
  constructor(nodeId: string = DESK) { this.nodeId = nodeId; }

  flush(): void { for (const go of this.waiting.splice(0)) go(); }
  async projects() { return { ok: true as const, value: { nodeId: this.nodeId, base: BASE, projects: [{ key: PROJECT, path: ROOT }, { key: "/notes", path: `${BASE}/notes` }] } }; }
  async checkouts(project: string) {
    const own = project === PROJECT ? this.trees.map((t) => ({ ...t, nodeId: this.nodeId })) : [];
    return { ok: true as const, value: { nodeId: this.nodeId, project, repo: own.length > 0, checkouts: own } };
  }
  async request(req: LinkRequest): Promise<LinkResponse> {
    this.sent.push(`${req.method} ${req.path}${req.body === undefined ? "" : ` ${JSON.stringify(req.body)}`}`);
    const [path = "", query = ""] = req.path.split("?"), q = Object.fromEntries(query.split("&").map((x) => x.split("=").map(decodeURIComponent)));
    return this.end(req.path, () => this.answer(path.replace("/node/api/", ""), req.method === "POST" ? (req.body as Record<string, string>) : q, req.method));
  }
  async bytes({ path, maxBytes }: { path: string; maxBytes: number }): Promise<LinkBytes> {
    this.sent.push(`GET ${path}`);
    const got = await this.end(path, () => { const page = this.pages[decodeURIComponent(path.split("project=")[1] ?? "")]; return page === undefined ? { status: 404, body: null } : page.length > maxBytes ? { status: 413, body: null } : { status: 200, body: page }; });
    return got.status === 200 ? { status: 200, contentType: "text/html; charset=utf-8", base64: (globalThis as unknown as { btoa(s: string): string }).btoa(got.body as string) } : got;
  }
  private async end(path: string, act: () => LinkResponse): Promise<LinkResponse> {
    const bad = this.fault && path.includes(this.fault.on) ? this.fault.as : null;
    if (bad) this.fault = null;
    if (bad === "not_sent") throw Object.assign(new Error("not sent"), { code: bad });
    const got = typeof bad === "object" && bad ? bad : act();
    this.after?.(path);
    if (this.slow) await new Promise<void>((go) => { this.waiting.push(go); });
    if (bad === "no_reply") throw Object.assign(new Error("no reply"), { code: bad });
    return got;
  }
  private answer(route: string, q: Record<string, string>, method: string): LinkResponse {
    if (route === "graph/install" && method === "GET") return { status: 200, body: this.tool };
    const state = this.states[q.project ?? ""];
    if (!state) return { status: 400, body: { error: "invalid project" } };
    if (route === "graph/state") return { status: 200, body: { ...state } };
    return { status: 404, body: { error: "not found" } };
  }
  /** Ends a build the desktop had running: a newer map, or with `same` nothing new. */
  finish(key: string, same = false): void {
    const s = this.states[key]!;
    this.states[key] = same ? { ...s, building: false } : stateOf({ head: s.head, built_commit: s.head, built_at: (s.built_at ?? T0) + 600 });
  }
}
