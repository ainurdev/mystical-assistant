/** The mock's time. Everything it does is worked out from this clock, so a test that steps it gets the same run every time. */
export interface Clock {
  /** Milliseconds since the epoch. */
  now(): number;
  sleep(ms: number): Promise<void>;
}

const timer = globalThis as unknown as { setTimeout(f: () => void, ms: number): unknown };
export const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((done) => { timer.setTimeout(done, ms); }) };

/** Moves only by step(), and by its own sleep(), which takes no real time. */
export function manualClock(start = Date.UTC(2026, 11, 25, 9)): Clock & { step(ms: number): void } {
  let t = start;
  return { now: () => t, step(ms) { t += ms; }, sleep: async (ms) => { t += ms; } };
}
