/**
 * DEVELOPMENT AND TESTS ONLY. Computer use on the pretend desktops: invented chats and apps, and no screen.
 *
 * It answers `GET sessions/<id>/computer` as the real one does (answers.json). Whatever else is sent to a
 * computer route is written down in `effects` and answered 501: nothing of this app may send one.
 */
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, type DemoName, type MockDesktop, type MockWorld, type MockWorldOptions } from "../mock/index.ts";

type Reply = ReturnType<MockDesktop["handle"]>;
const no = (status: number, error: string): Reply => ({ status, body: { error } });

export class MockComputer {
  mac = true;
  /** Mystical.app there: asks for work, or went quiet. */
  appOnline = true;
  /** Chats with the switch on. */
  readonly on = new Set<string>();
  /** The apps each chat was allowed. */
  readonly grants = new Map<string, string[]>();
  holder: { chatId: string; title: string; actions: number } | null = null;
  /** Requests a real desktop would have acted on. Has to stay empty. */
  readonly effects: string[] = [];
  /** Answers this instead, once: an answer of another shape. */
  odd: unknown = undefined;

  constructor(desktop: MockDesktop) {
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent);
      if (got.status !== 501) return got;
      const m = /^\/node\/api\/(?:sessions\/([A-Za-z0-9_-]+)\/computer|computer\/(?:call|app))$/.exec(path);
      if (!m) return got;
      const level = desktop.device!.level;
      if (level !== "admin" && (method !== "GET" || level === "run")) return no(403, `this device's access (${level}) doesn't include that`);
      if (method !== "GET" || !m[1]) { this.effects.push(`${method} ${path}`); return no(501, "the mock has no desktop to drive or stop"); }
      if (desktop.lacks.has("computer") || inner(from, "GET", `/node/api/sessions/${m[1]}`, undefined).status !== 200) return no(404, "not found");
      if (this.odd !== undefined) { const body = this.odd; this.odd = undefined; return { status: 200, body }; }
      return { status: 200, body: this.status(m[1]) };
    };
  }
  private status(id: string): Record<string, unknown> {
    const h = this.holder, mine = h?.chatId === id;
    return {
      available: this.mac, on: this.mac && this.on.has(id), app: { online: this.appOnline, ...(this.appOnline ? { screen: true, accessibility: true, signed: "Pretend Signer" } : {}) },
      driving: mine, busy_with: h && !mine ? h.title : null, actions: mine ? h.actions : 0, apps: this.grants.get(id) ?? [],
    };
  }
  // ── At the desktop ──
  allow(chatId: string, apps: string[]): void { this.on.add(chatId); this.grants.set(chatId, apps); }
  /** A chat starts to drive. Its apps have to be allowed first, as there. */
  drive(chatId: string, title: string, actions = 1): void {
    if (!this.grants.get(chatId)?.length) throw new Error("allow an app first");
    this.holder = { chatId, title, actions };
  }
  /** The turn ended: the desktop is free, and the apps stay allowed. */
  turnEnds(): void { this.holder = null; }
  /** Esc, the menu bar or Stop beside Driving, pressed there. */
  stopThere(): void { if (this.holder) this.grants.delete(this.holder.chatId); this.holder = null; }
}

/** Gives every desktop of a mock world computer use. Studio's "Split the basket rules" is driving; Laptop isn't a Mac. */
export function addComputers(world: MockWorld): ReadonlyMap<string, MockComputer> {
  const all = new Map([...world.desktops].map(([id, d]) => [id, new MockComputer(d)]));
  world.desktops.get(IDS.tower)?.lacks.add("computer");
  const studio = all.get(IDS.studio), laptop = all.get(IDS.laptop);
  if (studio) { studio.allow(IDS.longChat, ["Pretend Sheets", "Pretend Notes"]); studio.drive(IDS.longChat, "Split the basket rules", 12); }
  if (laptop) laptop.mac = false;
  return all;
}
/** The pretend desktops, paired. */
export function createComputerDemo(o: MockWorldOptions & { paired?: DemoName[] } = {}): { world: MockWorld; computers: ReadonlyMap<string, MockComputer> } {
  const world = createMockWorld(demoDesktops(), o);
  for (const n of o.paired ?? (["studio", "laptop"] as const)) world.pairNow(IDS[n], DEMO_PAIRING[n].grant);
  return { world, computers: addComputers(world) };
}
