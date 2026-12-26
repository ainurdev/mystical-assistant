/**
 * DEVELOPMENT AND TESTS ONLY. The weather of the pretend desktops: invented, and no weather service is asked.
 *
 * It answers `GET weather` as the real one does (answers.json), at full access only. Its search and its two
 * changes aren't modelled: the app must never ask for them.
 */
import type { MockDesktop, MockWorld } from "../mock/index.ts";

export const SAMPLE = {
  available: true, temp: 11, cond: "OVERCAST", hi: 14, lo: 7, wind: "12 km/h", hum: "80%", unit: "C",
  loc: "Mocktown, Made-up Region, NL", sunrise: "07:12", sunset: "17:21", tz: "Etc/Pretend",
};
/** The service failed and the desktop had nothing older. */
export const NONE = { ...SAMPLE, available: false, temp: null, cond: "OFFLINE", hi: null, lo: null, wind: "—", hum: "—", sunrise: null, sunset: null, tz: null };
/** The service left out what it is like now. The desktop sends that as zeros. */
export const PARTIAL = { ...SAMPLE, temp: 0, cond: "CLEAR", wind: "0 km/h", hum: "0%" };

export class MockWeather {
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
      if (got.status !== 501 || path !== "/node/api/weather") return got;
      const level = desktop.device!.level;
      if (level !== "admin") return { status: 403, body: { error: `this device's access (${level}) doesn't include that` } };
      if (method !== "GET") return { status: 404, body: { error: "not found" } };
      this.asked++;
      return this.status === 200 ? { status: 200, body: this.body } : { status: this.status, body: { error: "made up, at 52.3702, 4.8952" } };
    };
  }
}

/** Gives every desktop of a mock world a weather. */
export const addWeather = (world: MockWorld): ReadonlyMap<string, MockWeather> => new Map([...world.desktops].map(([id, d]) => [id, new MockWeather(d)]));
