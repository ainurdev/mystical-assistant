/**
 * Pretend role changes on a pretend desktop. DEVELOPMENT AND TESTS ONLY, like contract/mock, which it
 * extends without changing: it stands in front of one MockDesktop's `handle`, so pairing, networks,
 * lost replies and `traffic` stay the world's own. What it doesn't know goes on as before.
 *
 * The refusals are the bridge's words at 89bc66d1, held to answers.json. As there, it asks neither
 * whose chat it is nor what the chat is doing: the app has to, and a check can see whether it does.
 *
 * With #71's Butlers on the same desktop, attach those first and pass them as `boards`.
 */
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import type { MockWorld } from "../mock/world.ts";

/** #71's MockButler, as far as this needs it. */
export interface SeededBoard { readonly seed: { readonly id: string }; steppedDown: boolean; /** Its turns run on another machine: "new" before the first. */ far?: string | null }

const no = (status: number, error: string, more: object = {}): Reply => ({ status, body: { error, ...more } });
const ok = (body: unknown): Reply => ({ status: 200, body });
const OFF = "The experimental features are off. Turn them on in Settings.";
type Row = { id: string; title: string | null; project: string; origin?: string | null };

export class MockSetup {
  /** What a row of the list says over the mock's own: a chat of another kind, for a check. */
  readonly rows = new Map<string, object>();
  /** The old tasks of a chat, which make a former Butler of it. */
  readonly tasks = new Map<string, { id: string; seq: number; state: string }[]>();
  retro: { id: string; seq: number; state: "building" | "ready" } | null = null;
  automations: { id: string; name: string; enabled: boolean; session_id?: string; running?: boolean }[] = [];
  private readonly butlers = new Map<string, { since: number; pinned: boolean; name: string }>();
  private readonly titles = new Map<string, string>();
  private readonly d: MockDesktop;
  private readonly plain: MockDesktop["handle"];
  private readonly boards: SeededBoard[];
  private readonly now: () => number;

  constructor(d: MockDesktop, boards: SeededBoard[], now: () => number) { this.d = d; this.boards = boards; this.now = now; this.plain = d.handle.bind(d); d.handle = (...a) => this.handle(...a); }

  // ── At the desktop ─────────────────────────────────────────────────────────
  isButler(id: string): boolean { const s = this.boards.find((b) => b.seed.id === id); return s ? !s.steppedDown : this.butlers.has(id); }
  elevateThere(id: string, as: { pinned?: boolean; name?: string } = {}): void {
    const s = this.boards.find((b) => b.seed.id === id);
    if (s) s.steppedDown = false; else if (!this.butlers.has(id)) this.butlers.set(id, { since: this.now(), pinned: false, name: "", ...as });
  }
  stepDownThere(id: string): void { const s = this.boards.find((b) => b.seed.id === id); if (s) s.steppedDown = true; else this.butlers.delete(id); }

  // ── The port ───────────────────────────────────────────────────────────────
  private named(c: Row): object {
    return { device: null, team: null, job: null, goal: null, ...(this.d.experimental ? { parent_session: null, member: null } : {}), ...c, title: c.title ?? this.titles.get(c.id) ?? null, butler: this.isButler(c.id), ...(this.boards.some((b) => b.seed.id === c.id && b.far) ? { node: "another-machine" } : {}), ...this.rows.get(c.id) };
  }
  /** Whether that chat is there, with the desktop's own eyes. */
  private has(id: string): boolean {
    const d = this.d, had = d.device, off = d.clockOff;
    d.device = { id: "the-desktop-itself", name: "", network: "both", level: "admin", kind: "mine" }; d.clockOff = false;
    try { return !!id && this.plain({ deviceId: "the-desktop-itself", route: "lan" }, "GET", `/node/api/sessions/${id}?tail=1`, undefined).status === 200; } finally { d.device = had; d.clockOff = off; }
  }
  /** With #84's automations behind this one, their answer stays whole: its modes, kinds and clock too. */
  private listed(got: Reply): Reply {
    const b = (got.status === 200 ? got.body : {}) as { automations?: MockSetup["automations"] };
    return ok({ ...b, automations: [...this.automations, ...b.automations ?? []] });
  }
  private board(id: string, tasks = this.tasks.get(id) ?? []): Reply {
    const b = this.butlers.get(id);
    if (!b && !tasks.length) return ok({ error: "This chat isn't a Butler.", butler: null, tasks: [] });
    return ok({ butler: { id, title: this.titles.get(id) ?? "Butler", since: b?.since ?? null, by: b ? "you" : null, busy: false, pinned: b?.pinned ?? false, name: b?.name ?? "", logo: "" }, retro: this.retro, tasks, max_running: 6 });
  }

  private handle(from: Parameters<MockDesktop["handle"]>[0], method: string, path: string, sent: unknown): Reply {
    const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace(/^\/node\/api\//, ""), go = () => this.plain(from, method, path, sent), { d } = this;
    const body = (typeof sent === "object" && sent !== null ? sent : {}) as Record<string, unknown>;
    const role = method === "POST" && /^butler\/(elevate|step-down)$/.test(sub), read = method === "GET" && sub === "butler", make = method === "POST" && sub === "sessions", list = method === "GET" && /^sessions(\/[A-Za-z0-9_-]+)?$/.test(sub), autos = method === "GET" && sub === "automations";
    if (!(role || read || make || list || autos)) return go();
    if (list || make) {
      if (make && body.butler && !d.lacks.has("butler") && !d.experimental) {
        const was = this.plain(from, "GET", "/node/info", undefined);
        if (was.status !== 200) return was;
        return d.spec.projects.includes(String(body.project ?? "")) ? no(400, "A Butler needs EXPERIMENTAL on (Settings ▸ Experimental): its tools come with it.") : no(404, "no such project on this machine");
      }
      const got = go(), b = got.body as { session?: Row; sessions?: Row[] };
      if (got.status !== 200 || d.lacks.has("butler")) return got;
      if (b.sessions) return ok({ ...b, sessions: b.sessions.map((c) => this.named(c)) });
      if (b.session && body.butler) { this.elevateThere(b.session.id); this.titles.set(b.session.id, `Butler · ${b.session.project.split("/").pop()!}`); }
      // A chat's own page has the stored column, JSON text or null, where the list and a new chat's answer have a boolean.
      return b.session ? ok({ ...b, session: { ...this.named(b.session), ...(make ? {} : { butler: this.isButler(b.session.id) ? '{"since": 1}' : null }) } }) : got;
    }
    // Who asks, from where and when is the desktop's to judge, in its own words.
    const info = this.plain(from, "GET", "/node/info", undefined);
    if (info.status !== 200) return info;
    const { level } = info.body as { level: string };
    if (autos) return level !== "admin" ? no(403, `this device's access (${level}) doesn't include that`) : d.experimental ? this.listed(go()) : no(409, OFF);
    if (d.lacks.has("butler")) return no(404, "not found");
    if (!d.experimental) return no(409, OFF);
    const id = read ? decodeURIComponent(/(?:^|&)session=([^&]*)/.exec(search)?.[1] ?? "") : String(body.session_id ?? "");
    if (read && this.boards.some((b) => b.seed.id === id && b.far === "new")) return go(); // the same empty board, Butler or not
    if (read && this.boards.some((b) => b.seed.id === id)) {
      const got = go(), b = got.body as { butler?: object | null };
      return got.status === 200 && b.butler ? ok({ ...b, butler: { ...b.butler, since: this.isButler(id) ? 1 : null } }) : got;
    }
    if (!this.has(id)) return no(404, "No such chat.");
    // A part of the mock behind this one may keep a board of its own (#87's does).
    const kept = read && !this.tasks.has(id) ? (go().body as { tasks?: { id: string; seq: number; state: string }[] } | null)?.tasks : null;
    if (read) return this.board(id, kept?.length ? kept : undefined);
    if (sub === "butler/step-down") { this.stepDownThere(id); return ok({ ok: true }); }
    const row = this.rows.get(id) as { parent_session?: string; butler_of?: object } | undefined;
    if (!this.isButler(id) && row?.parent_session) return no(400, "A helper can't be a Butler: only a chat of its own can.");
    if (!this.isButler(id) && row?.butler_of) return no(400, "This chat is a Butler's task: its Butler manages it.");
    this.elevateThere(id);
    return this.boards.some((b) => b.seed.id === id) ? this.handle(from, "GET", `/node/api/butler?session=${id}`, undefined) : this.board(id);
  }
}

/** Gives every desktop of a mock world the routes. Once, after every other part of the mock, before anything is asked. */
export function addButlerSetup(world: MockWorld, o: { boards?: Record<string, SeededBoard[]>; now?: () => number } = {}): Map<string, MockSetup> {
  const now = o.now ?? (() => Date.now() / 1000);
  return new Map([...world.desktops].map(([id, d]) => [id, new MockSetup(d, o.boards?.[id] ?? [], now)]));
}
