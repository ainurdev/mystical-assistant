/**
 * DEVELOPMENT AND TESTS ONLY. The load of the pretend desktops: invented numbers, and no computer is measured.
 *
 * It answers `GET sysinfo` as the real one does (answers.json), at every level. A POST there is
 * refused, as on a real one.
 */
import type { MockDesktop, MockWorld } from "../mock/index.ts";

/** What a phone gets is all of this; the app keeps three fields of it. */
export const SAMPLE = {
  available: true, host: "pretend-host", cpu: 42, mem_used: 9.4, mem_total: 31.2, mem_pct: 30,
  net_up: 1.5, net_down: 20.5, load: 3.2, procs: 321, state: "NOMINAL",
};
/** bridge/sysinfo.py without psutil. */
export const NO_PSUTIL = {
  available: false, host: "pretend-host", cpu: 0, mem_used: 0, mem_total: 0, mem_pct: 0,
  net_up: 0, net_down: 0, load: 0, procs: 0, state: "NOMINAL",
};

export class MockLoad {
  /** The next answers, whatever their shape. */
  body: unknown = { ...SAMPLE };
  /** Answers this status instead of 200. */
  status = 200;
  /** How often it was asked. */
  asked = 0;

  constructor(desktop: MockDesktop) {
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent);          // it decides who gets in
      if (got.status !== 501 || path !== "/node/api/sysinfo") return got;
      const level = desktop.device!.level;
      if (method !== "GET") return level === "admin" ? { status: 404, body: { error: "not found" } } : { status: 403, body: { error: `this device's access (${level}) doesn't include that` } };
      this.asked++;
      return this.status === 200 ? { status: 200, body: this.body } : { status: this.status, body: { error: "made up" } };
    };
  }
}

/** Gives every desktop of a mock world a load. */
export const addLoads = (world: MockWorld): ReadonlyMap<string, MockLoad> => new Map([...world.desktops].map(([id, d]) => [id, new MockLoad(d)]));
