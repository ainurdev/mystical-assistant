/**
 * DEVELOPMENT AND TESTS ONLY. The shared browser of the pretend desktops: invented tabs, and no browser.
 *
 * It answers `chat/design-browser` with op "state" as the real one does (answers.json). Any other op is
 * written down in `effects` with what the real desktop would do, and answered 501: nothing of this app
 * may send one, and a check that looks there sees it.
 */
import type { Chat } from "../../shared/node/index.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, type DemoName, type MockDesktop, type MockWorld, type MockWorldOptions } from "../mock/index.ts";

type Body = Record<string, unknown>;
type Reply = ReturnType<MockDesktop["handle"]>;
export interface MockTab { id: string; url: string; title: string }
export interface MockView {
  mode: "stream" | "native";
  tabs: MockTab[];
  /** Index of the one on screen, or -1. */
  active: number;
  lastUrl: string;
  loading: boolean;
  /** What a desktop app's own view says, while one shows it. */
  app: { url: string; title: string; canBack: boolean; canForward: boolean; loading: boolean } | null;
}
export const nothing = (): MockView => ({ mode: "stream", tabs: [], active: -1, lastUrl: "", loading: false, app: null });

/** Invented pages on names that belong to nobody (RFC 2606). */
const SEED: Record<string, MockView> = {
  [IDS.longChat]: {
    ...nothing(), active: 1, lastUrl: "http://localhost:5173/basket?session=pretend-private",
    tabs: [{ id: "A1", url: "https://docs.example.com/guides/checkout/", title: "Checkout guide" }, { id: "A2", url: "http://localhost:5173/basket?session=pretend-private#total", title: "Pretend shop: your basket" }],
  },
  [IDS.shortChat]: { ...nothing(), lastUrl: "https://books.example.com/lists/spring" },
  [IDS.editorChat]: { ...nothing(), mode: "native", app: { url: "https://notes.example.com/today", title: "Pretend notes", canBack: true, canForward: false, loading: false } },
};
const EFFECT: Record<string, string> = {
  frame: "may start Chromium, load the last address, bring a tab to the front", input: "acts on whatever is on screen",
  mode: "changes the view for everybody", clear: "deletes the sign-ins of the whole project",
};
const no = (status: number, error: string): Reply => ({ status, body: { error } });
const fnv = (s: string): string => { let a = 0x811c9dc5; for (let i = 0; i < s.length; i++) a = Math.imul(a ^ s.charCodeAt(i), 16777619); return (a >>> 0).toString(16).padStart(8, "0"); };

/**
 * The one request of this route that reads. Only by its whole body: `mode`, `clear`, `frame` and `input` act on the desktop
 * (89bc66d1, bridge/design_browser.py `route`), and so might a state read that carries anything more.
 */
export function isStateRead(r: { method: string; path: string; body?: unknown }): boolean {
  const body = (r.body ?? {}) as Body;
  return r.method === "POST" && r.path === "/node/api/chat/design-browser" && body.op === "state" && typeof body.session_id === "string" && Object.keys(body).length === 2;
}

export class MockBrowsers {
  /** By chat. */
  readonly views = new Map<string, MockView>(Object.entries(JSON.parse(JSON.stringify(SEED)) as Record<string, MockView>));
  /** Chats without a project folder. */
  readonly bare = new Set<string>();
  /** Helpers, and the chat that started each. */
  readonly helpers = new Map<string, string>();
  /** What a real desktop would have done, for every op that isn't "state". */
  readonly effects: string[] = [];

  constructor(desktop: MockDesktop) {
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent), body = (sent ?? {}) as Body;
      // A real page's row always says whether the chat is a helper. The mock's leaves it out.
      const one = method === "GET" && got.status === 200 ? /^\/node\/api\/sessions\/([A-Za-z0-9_-]+)(\?|$)/.exec(path) : null;
      if (one) return { ...got, body: { ...(got.body as Body), session: { parent_session: this.helpers.get(one[1]!) ?? null, ...(got.body as { session: Body }).session } } };
      if (got.status !== 501 || method !== "POST" || path !== "/node/api/chat/design-browser") return got;
      const level = desktop.device!.level, sid = String(body.session_id ?? "");
      if (level !== "admin") return no(403, `this device's access (${level}) doesn't include that`);
      if (desktop.lacks.has("design-browser")) return no(404, "not found");
      if (!desktop.experimental) return no(409, "The experimental features are off. Turn them on in Settings.");
      const page = inner(from, "GET", `/node/api/sessions/${sid}`, undefined);
      if (page.status !== 200) return no(404, "not found");
      if (this.bare.has(sid)) return no(400, "This chat has no project folder.");
      const op = String(body.op || "state");
      if (op !== "state") {
        if (!(op in EFFECT)) return no(400, "op is state, mode, clear, frame or input.");
        this.effects.push(`${op}: ${EFFECT[op]}`);
        return no(501, `the mock has no browser to do ${op} in`);
      }
      return { status: 200, body: this.state(this.helpers.get(sid) ?? sid, (page.body as { session: Chat }).session.project) };
    };
  }
  view(chatId: string): MockView { let v = this.views.get(chatId); if (!v) this.views.set(chatId, v = nothing()); return v; }
  private state(chatId: string, project: string): Body {
    const v = this.view(chatId), same = { mode: v.mode, default: "stream", profile: `p-${fnv(project)}${fnv(`${project}/`)}` }, a = v.tabs[v.active];
    if (v.mode === "native" && v.app) return { ...same, ...v.app, tabs: [] };
    return { ...same, url: a ? a.url : v.lastUrl, title: a?.title ?? "", loading: !!a && v.loading, tabs: v.tabs.map((t, i) => ({ ...t, active: i === v.active })), canBack: true, canForward: true };
  }
  // ── At the desktop ──
  /** The agent, or somebody at the desk, opens another tab. */
  openThere(chatId: string, url: string, title: string): void {
    const v = this.view(chatId);
    v.tabs.push({ id: `A${v.tabs.length + 1}`, url, title });
    v.active = v.tabs.length - 1;
    v.lastUrl = url;
  }
  /** Thirty quiet minutes, or a restart that kept nothing: tabs go. */
  stopThere(chatId: string): void { Object.assign(this.view(chatId), { tabs: [], active: -1, loading: false }); }
}

/** Gives every desktop of a mock world its shared browsers. Call it once; it goes with the other parts' `add…`. */
export function addBrowsers(world: MockWorld): ReadonlyMap<string, MockBrowsers> {
  world.desktops.get(IDS.tower)?.lacks.add("design-browser");
  return new Map([...world.desktops].map(([id, d]) => [id, new MockBrowsers(d)]));
}
/** The pretend desktops, paired, with Experimental on at Studio. */
export function createBrowserDemo(o: MockWorldOptions & { paired?: DemoName[] } = {}): { world: MockWorld; browsers: ReadonlyMap<string, MockBrowsers> } {
  const world = createMockWorld(demoDesktops(), o);
  for (const n of o.paired ?? (["studio", "laptop"] as const)) world.pairNow(IDS[n], DEMO_PAIRING[n].grant);
  world.desktop(IDS.studio).experimental = true;
  return { world, browsers: addBrowsers(world) };
}
