/**
 * What a desktop says about its own load, read field by field.
 *
 * From bridge/sysinfo.py `host_stats`, over GET sysinfo. The processor, the memory, the disk and the
 * temperature are kept. Its host name, process count and network rates are nobody's business here and go no further
 * than this file. Its load average isn't kept either: without the number of cores, which it doesn't send,
 * nobody can tell whether 6 is much.
 *
 * An older one (89bc66d1) sends no disk or temperature, and has no word for "I couldn't measure that": it
 * sends 0, where a newer one sends null. So each 0 is read for what it can mean:
 *  - `available: false`, with zeros all over: it has no way to measure. No number of it counts.
 *  - a memory of 0 in total: not measured. No computer has none.
 *  - a processor at 0: idle; from an older one (no disk in its answer) also not measured, or nothing to
 *    compare with yet (contract/desktopLoad/README.md). The 0 is kept, and words.ts says which.
 */
export interface Measured {
  kind: "measured";
  /** Percent of all cores together, whole. Null: no usable number. 0 may also mean that it wasn't measured. */
  cpu: number | null;
  /** `percent` in use, whole; a 0 here is a real one. `total` in GB as the desktop counts them (1024³ bytes). Null: not measured, or no usable numbers. */
  memory: { percent: number; total: number } | null;
  /** The disk its home folder is on: `percent` in use, GB `free` and in `total`. Null: not measured. Absent: an older Mystical, which doesn't say. */
  disk?: { percent: number; free: number; total: number } | null;
  /** °C of its processor. "none": no sensor it can read. Null: no usable number. Absent: an older Mystical. */
  temperature?: number | "none" | null;
}
/** `unsupported`: that desktop can't measure at all. */
export type LoadReading = Measured | { kind: "unsupported" };

export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const percent = (x: unknown): number | null => (typeof x === "number" && x >= 0 && x <= 100 ? Math.round(x) : null);

const size = (x: unknown): number | null => (typeof x === "number" && x >= 0 && x < 1e6 ? Math.round(x * 10) / 10 : null);

/** Null: not an answer this app knows. Then nothing of it is shown. */
export function readLoad(b: unknown): LoadReading | null {
  if (!isObject(b) || typeof b.available !== "boolean") return null;
  if (!b.available) return { kind: "unsupported" };
  const cpu = percent(b.cpu), used = percent(b.mem_pct), total = b.mem_total;
  const memory = used !== null && typeof total === "number" && total >= 0.1 && total < 1e6 ? { percent: used, total: Math.round(total * 10) / 10 } : null;
  if (cpu === null && memory === null) return null;
  const more: Pick<Measured, "disk" | "temperature"> = {};
  if (b.disk_pct !== undefined) {
    const p = percent(b.disk_pct), free = size(b.disk_free), all = size(b.disk_total);
    more.disk = p !== null && free !== null && all ? { percent: p, free, total: all } : null;
  }
  if (b.temp !== undefined) more.temperature = b.temp === null ? "none" : typeof b.temp === "number" && b.temp > 0 && b.temp < 130 ? Math.round(b.temp) : null;
  return { kind: "measured", cpu, memory, ...more };
}
