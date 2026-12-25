/**
 * Release notes for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addReleaseNotes(world)` stands in front of
 * each desktop's `handle`, so who is let in and every fault of the world stay the mock desktop's own.
 * releaseNotes.check.ts holds it to answers.json, which the real handlers wrote. Everything is invented,
 * and what no screen may show has the word HIDDEN in it.
 */
import type { Level } from "../../shared/node/wire.ts";
import { realClock, type Clock } from "../mock/clock.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { createDemoWorld, IDS, type DemoName } from "../mock/fixtures.ts";
import type { MockWorld, MockWorldOptions } from "../mock/world.ts";

export const HIDDEN = "invented-note-never-shown";
const LEVELS: Level[] = ["run", "work", "admin"];
const FROM = "a1b2c3d".padEnd(40, "0"), TO = "d4e5f6a".padEnd(40, "0");

/** One record as bridge/notices.py _row makes it. */
export function rawUpdate(id: number, at: number, title: string, lines: string[], meta: Record<string, unknown> = {}, more: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id, at, kind: "updated", verb: "UPDATED", group: "updates", tier: "news", source: "bridge", subject: `update:${HIDDEN}`, title, body: lines.join("\n"), read: false, ...more,
    meta: { from: FROM, to: TO, commits: lines.length + 3, branch: "master", rest: 3, url: `https://example.com/${HIDDEN}`, ai: true, ...meta },
  };
}

export class MockReleaseNotes {
  rows: unknown[];
  constructor(desktop: MockDesktop, rows: unknown[]) {
    this.rows = rows;
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent): Reply => {
      const got = inner(from, method, path, sent);
      if (path.split("?", 1)[0] !== "/node/api/changelog" || method !== "GET" || got.status === 401) return got;
      const level = desktop.device!.level;
      if (LEVELS.indexOf(level) < LEVELS.indexOf("admin")) return { status: 403, body: { error: `this device's access (${level}) doesn't include that` } };
      if (desktop.lacks.has("changelog")) return { status: 404, body: { error: "not found" } };
      return { status: 200, body: { notices: this.rows, project: `/${HIDDEN}` } };
    };
  }
}

/** `now` in seconds. Studio's and Laptop's have the same numbers. */
export function demoReleaseNotes(now: number): Record<string, unknown[]> {
  const ago = (days: number) => now - days * 86400;
  const long = Array.from({ length: 44 }, (_, i) => rawUpdate(46 - i, ago(4 + i * 3), `Invented update ${46 - i}`, ["Lists — They open a little faster", "Fixes — Small ones all over"], { ai: i % 2 === 0 }, { read: true }));
  return {
    [IDS.studio]: [
      rawUpdate(49, ago(1), "Quieter evenings and a wider reading list", ["Quiet hours — The bell waits until morning", "Reading list — Long titles wrap instead of being cut"],
        { go: ["settings:notifications", null], written: ago(0.1) }, { kind: "coming", subject: "coming", verb: "COMING" }),
      rawUpdate(48, ago(2), "Usage limits, answers and a calmer sidebar", [
        "Usage limits — A card holds the chat while it waits and counts down to the reset", "Answers — A question shows what you picked",
        "Sidebar — Finished chats fade", "Links — See https://example.com/invented for more, or run token=invented-value-1234"],
      { go: ["rail:usage", null, "settings:appearance", null], when: ["a login reaches its limit", "a question was answered", null, null], media: [{ still: `${HIDDEN}.webp`, clip: null }, { still: null, clip: `${HIDDEN}.mp4` }, null, null] }),
      rawUpdate(47, ago(3), "Git and Lists", ["Git — name the branch a pull goes to", "Lists — keep their place"], { ai: false }, { read: true }),
      ...long,
    ],
    [IDS.laptop]: [rawUpdate(48, ago(9), "Another machine's update with the same number", ["Laptop — Only this desktop has it"])],
  };
}

export function addReleaseNotes(world: MockWorld, clock: Clock = realClock): ReadonlyMap<string, MockReleaseNotes> {
  const rows = demoReleaseNotes(clock.now() / 1000);
  return new Map([...world.desktops].map(([id, d]) => [id, new MockReleaseNotes(d, rows[id] ?? [])]));
}
export function createReleaseNotesDemo(o: MockWorldOptions & { paired?: DemoName[] } = {}): { world: MockWorld; notes: ReadonlyMap<string, MockReleaseNotes> } {
  const world = createDemoWorld(o);
  return { world, notes: addReleaseNotes(world, o.clock) };
}
