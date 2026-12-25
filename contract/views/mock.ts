/**
 * Data views and kept views for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `withViews(specs)` gives Studio and Laptop
 * chats that drew views, before a world is made of them. `addViews(world)` then stands in front of
 * each desktop's `handle`, as the other parts' mocks do and in any order with them, so contract/mock
 * stays as it is: who is let in and every fault of `world.lose` are the mock desktop's own.
 * views.check.ts holds these answers to answers.json, which the real handlers wrote.
 */
import type { Level, RunEvent, StoredEvent, Turn } from "../../shared/node/wire.ts";
import type { DesktopSpec, MockDesktop, Reply } from "../mock/desktop.ts";
import { DEMO_PAIRING, demoDesktops, IDS, type DemoName } from "../mock/fixtures.ts";
import { createMockWorld, type MockWorld, type MockWorldOptions } from "../mock/world.ts";
import { SAMPLES, type SampleName } from "./samples.gen.ts";

type Body = Record<string, unknown>;
const T0 = Date.UTC(2026, 11, 25, 8) / 1000;
/** Of its own: the sample docs have the ids of only `e`s, and Studio has both. */
const id = (n: number) => `71e5${n}`.padEnd(32, "0");
export const VIEW_CHATS = { numbers: id(1), odd: id(2), laptop: id(3) } as const;

/** 5,000 rows, as many as a sheet holds. */
export function bigSheet(rows = 5000): Body {
  const all = Array.from({ length: rows }, (_, i) => ({ id: `ORD-${String(i + 1).padStart(5, "0")}`, customer: ["Kim", "Noor", "Sam", "سارا"][i % 4]!, amount: ((i * 7919) % 50_000) / 100, day: `2026-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}` }));
  return { type: "data", view: "table", title: "Every order", caption: "", source: "/home/kim/shop/orders.db", as_of: "2026-12-25", ref: "v1",
    columns: [{ key: "id", label: "Order", type: "text", currency: "" }, { key: "customer", label: "Customer", type: "text", currency: "" }, { key: "amount", label: "Amount", type: "money", currency: "EUR" }, { key: "day", label: "Day", type: "date", currency: "" }],
    rows: all, totals: { amount: Math.round(all.reduce((t, r) => t + r.amount, 0) * 100) / 100 } };
}
const LONG = "A name that goes on for much longer than anybody would want a column to be, because it was pasted from somewhere else entirely";
/** What no desktop's builder lets through, but an edited file or a newer desktop could hold. */
export const ODD: Body[] = [
  { type: "data", view: "table", title: `<b>Not bold</b> \u202etxt.exe ${LONG}`, caption: "<img src=x onerror=alert(1)>", ref: "v1", columns: [{ key: "a", label: LONG, type: "text" }, { key: "constructor", label: "نام کالا", type: "money", currency: "EUR" }, null, { label: "no key" }],
    rows: [{ a: LONG, constructor: 12 }, { a: { deep: [1] }, constructor: "twelve" }, "not a row", { a: "/home/kim/shop/secret.txt" }], totals: { constructor: "a lot" } },
  { type: "data", view: "hologram", title: "From a newer desktop", ref: "v2" },
  { type: "data", view: "chart", kind: "radar", title: "A chart this app doesn't know", ref: "v3", format: "number", series: [{ key: "n", label: "Count" }], points: [{ x: "one", n: 1 }, { x: "two", n: null }] },
  { type: "data", view: "diagram", kind: "flow", title: "A flow with loose ends", ref: "v4", nodes: [{ id: "a", label: "Here" }, { id: "a", label: "Here again" }, { id: "b" }], edges: [{ from: "a", to: "nowhere" }, { from: "a", to: "b", label: 4 }, null], clusters: [{ id: "x", nodes: ["a", "zz"] }] },
  { type: "data", view: "table", title: "Nothing in it", ref: "v5", columns: "many", rows: 7 },
];

export function withViews(specs: DesktopSpec[]): DesktopSpec[] {
  const chat = (cid: string, project: string, title: string, turns: { prompt: string; events: RunEvent[] }[], ago: number): DesktopSpec["chats"][number] => {
    const started = T0 - ago, rows: Turn[] = [], events: StoredEvent[] = [];
    turns.forEach((t, i) => {
      const tid = cid.slice(0, 28) + (i + 1).toString(16).padStart(4, "0"), at = started + i * 60;
      rows.push({ id: tid, seq: i, prompt: t.prompt, status: "done", started: at, elapsed: 30, cost: 0, sent_by: null, attachments: [] });
      t.events.forEach((e, k) => events.push({ ...e, seq: events.length, turn_id: tid, at: at + k }));
    });
    return { chat: { id: cid, title, project, origin: "dashboard", created: started, updated: started + turns.length * 60, asked: started, archived: 0, branch: "main", agent: "claude", account: "", profile_id: null, node: "", missing: false, model: null, permission_mode: "auto", effort: null }, turns: rows, events };
  };
  const said = (result: string): RunEvent => ({ type: "result", result, cost: 0, elapsed: 30, is_error: false });
  const shows = (prompt: string, names: readonly SampleName[], text: (refs: string[]) => string) =>
    ({ prompt, events: [...names.map((k) => SAMPLES[k] as unknown as RunEvent), said(text(names.map((k) => `[[view:${SAMPLES[k].ref}]]`)))] });
  const studio = specs.find((d) => d.id === IDS.studio), laptop = specs.find((d) => d.id === IDS.laptop);
  studio?.chats.push(
    chat(VIEW_CHATS.numbers, "/shop", "Close the month", [
      shows("How did November go?", ["figures", "costs", "change"], ([a, b]) => `Income went up.\n\n${a}\n\nThe shop took most of it.\n\n${b}\n\nAsk me for \`[[view:v1]]\` again any time.`),
      shows("How are the builds and the tests?", ["builds", "coverage", "speed", "sprint", "memory", "where"], (r) => `Here they are.\n\n${r.join("\n\n")}`),
      shows("Can I buy the laptop now?", ["savings"], ([a]) => `Not without going below zero.\n\n${a}`),
      shows("Show me how an order goes, the plan and the change", ["checkout", "plan", "board", "rounding"], (r) => r.join("\n\n")),
    ], 600),
    chat(VIEW_CHATS.odd, "/shop", "Odd views", [{ prompt: "Show all orders", events: [bigSheet() as unknown as RunEvent, said("All of them. [[view:v1]]")] }, { prompt: "Try what doesn't fit", events: [...(ODD as unknown as RunEvent[]), said("[[view:v1]] [[view:v9]]")] }], 1200));
  laptop?.chats.push(chat(VIEW_CHATS.laptop, "/shop", "Costs on the laptop", [shows("What did it cost?", ["costs"], ([a]) => `This much. ${a}`)], 900));
  return specs;
}

const ok = (body: object): Reply => ({ status: 200, body }), no = (status: number, error: string): Reply => ({ status, body: { error } });
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const SUBS = ["saved-views", "chat/views", "chat/view-save", "saved-views/delete", "view-prefs"];

export class MockViews {
  /** What each project keeps, oldest first: its files. */
  readonly files = new Map<string, { id: string; view: Body; from: string }[]>();
  /** How many a project may keep. */
  most = 300;
  diffMode: "unified" | "split" | "code" = "unified";
  /** The files in the order the desktop was asked to write them, lost replies too. */
  readonly writes: string[] = [];

  constructor(desktop: MockDesktop, now: () => number) {
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent), [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", "");
      if (got.status !== 501 || !SUBS.includes(sub) || (method === "GET") !== (sub === "saved-views" || sub === "view-prefs")) return got;
      const level: Level = desktop.device!.level, body = (sent ?? {}) as Body;
      if (level !== "admin") return no(403, `this device's access (${level}) doesn't include that`);
      if (desktop.lacks.has("saved-views")) return no(404, "not found");
      if (sub === "view-prefs") return ok({ diff_mode: this.diffMode });
      if (!desktop.experimental) return no(409, "The experimental features are off. Turn them on in Settings.");
      const cid = method === "GET" ? /(?:^|&)session=([^&]*)/.exec(search)?.[1] ?? "" : String(body.session_id ?? "");
      const page = inner(from, "GET", `/node/api/sessions/${cid}`, undefined), chat = page.status === 200 ? (page.body as { session: { project: string }; events: StoredEvent[] }) : null;
      const kept = chat ? this.of(chat.session.project) : [];
      if (sub === "saved-views") return ok({ views: [...kept].reverse().map((k) => ({ id: k.id, view: copy(k.view), session: k.from, chat: this.title(inner, from, k.from) })) });
      if (sub === "saved-views/delete") {
        const i = kept.findIndex((k) => k.id === body.id);
        if (i < 0) return no(404, "No such view.");
        this.writes.push(`remove ${kept.splice(i, 1)[0]!.id}`);
        return ok({ ok: true });
      }
      if (!chat) return no(404, "not found");
      const drawn = chat.events.filter((e) => e.type === "data");
      if (sub === "chat/views") return ok({ views: drawn.map(({ seq, turn_id, at, ...view }) => ({ seq, turn: turn_id, at, view: copy(view), saved: "" })) });
      const view = body.view as Body | undefined;
      if (view?.type !== "data" || !["table", "chart", "kanban", "stats", "diagram", "diff"].includes(String(view.view))) return no(400, "That isn't a view.");
      if (kept.length >= this.most) return no(400, `This project already keeps ${this.most} views. Remove some first.`);
      const slug = String(view.title || "view").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "view";
      const name = `${new Date(now()).toISOString().slice(0, 19).replace("T", "_").replace(/:/g, "-")}-${slug}`, { saved_from: _, ...rest } = view, file = { id: name, view: copy(rest), from: cid };
      // Two of one title in the same second are one file on a real desktop too.
      const same = kept.findIndex((k) => k.id === name);
      if (same < 0) kept.push(file); else kept[same] = file;
      this.writes.push(`keep ${name}`);
      return ok({ ok: true, id: name });
    };
  }
  private of(project: string) { let l = this.files.get(project); if (!l) this.files.set(project, l = []); return l; }
  private title(inner: MockDesktop["handle"], from: Parameters<MockDesktop["handle"]>[0], cid: string): string | null {
    const got = inner(from, "GET", `/node/api/sessions/${cid}`, undefined);
    return got.status === 200 ? ((got.body as { session: { title: string | null } }).session.title ?? "") : null;
  }
}

/** Gives every desktop of a mock world its kept views. Call it once. `now` in ms, as the world's clock. */
export function addViews(world: MockWorld, o: { now?: () => number } = {}): ReadonlyMap<string, MockViews> {
  world.desktops.get(IDS.tower)?.lacks.add("saved-views");
  return new Map([...world.desktops].map(([did, d]) => [did, new MockViews(d, o.now ?? Date.now)]));
}

/** `createDemoWorld` with views. */
export function createViewsDemo(o: MockWorldOptions & { paired?: DemoName[] } = {}): { world: MockWorld; views: ReadonlyMap<string, MockViews> } {
  const world = createMockWorld(withViews(demoDesktops()), { latencyMs: 80, ...o }), clock = o.clock;
  for (const n of Object.keys(DEMO_PAIRING) as DemoName[]) {
    const { grant, code } = DEMO_PAIRING[n];
    world.desktop(IDS[n]).openCode(grant, code, true);
    if ((o.paired ?? ["studio", "laptop"]).includes(n)) world.pairNow(IDS[n], grant);
  }
  return { world, views: addViews(world, clock ? { now: () => clock.now() } : {}) };
}
