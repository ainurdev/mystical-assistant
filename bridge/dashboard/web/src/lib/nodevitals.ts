/** How full each machine is, for the machine row (NodeScopeRow) and its cards.
 *
 *  Busy is the fuller of a machine's CPU and memory, because either one full stops new work.
 *  Disk and temperature never count towards it: a disk at 95% is worth a red line of its own,
 *  but the machine still has room to run on.
 *
 *  The numbers are each machine's own (bridge/sysinfo.py, GET sysinfo). A machine on an older
 *  Mystical sends no disk or temperature (undefined here), and 0 for a CPU it couldn't measure,
 *  which was nearly every read (bridge/sysinfo.py): a 0 from one counts as not measured. */

export type NodeState = "online" | "offline" | "removed" | "unknown";

export interface Vitals {
  available: boolean;
  cpu: number | null;
  mem_used: number; mem_total: number; mem_pct: number;
  disk_free?: number | null; disk_total?: number | null; disk_pct?: number | null;
  /** °C; null: no sensor it can read. */
  temp?: number | null;
}
export type Reading = { kind: "vitals"; v: Vitals; busy: number } | { kind: "wait" | "none" | "offline" | "removed" };

const memory = (v: Vitals): number | null => (v.mem_total > 0 ? v.mem_pct : null);

export const cpu = (v: Vitals): number | null => (v.cpu === 0 && v.temp === undefined ? null : v.cpu);

export function busy(v: Vitals): number | null {
  const m = memory(v), c = cpu(v);
  return c == null ? m : m == null ? c : Math.max(c, m);
}

/** Which of the two the number is. */
export function setBy(v: Vitals): string {
  const m = memory(v), c = cpu(v);
  if (c == null) return "Memory only: CPU isn't measured";
  if (m == null) return "CPU only: memory isn't measured";
  return c === m ? "CPU and memory are level" : c > m ? "CPU is busier than memory" : "Memory is busier than CPU";
}

const LIMITS = { busy: [75, 90], disk: [85, 95], temp: [80, 92] } as const;
export type Level = "" | "warn" | "err";
export function level(of: keyof typeof LIMITS, n: number | null | undefined): Level {
  const [warn, err] = LIMITS[of];
  return n == null || n < warn ? "" : n < err ? "warn" : "err";
}

/** What to show for a machine. The last numbers stay through a failed read, until it counts as
 *  not answering. */
export function reading(state: NodeState, v: Vitals | undefined, failed: boolean): Reading {
  if (state === "offline" || state === "removed") return { kind: state };
  if (!v) return { kind: failed ? "none" : "wait" };
  const b = v.available ? busy(v) : null;
  return b == null ? { kind: "none" } : { kind: "vitals", v, busy: b };
}

/** The machine with the most room, when there are two to compare and one is ahead. One with only
 *  its CPU or its memory measured is never it: the other may be full. When such a one looks as
 *  free, nobody is named, because the table would seem to say otherwise. */
export function roomiest(all: { name: string; got: Reading }[]): { name: string; free: number } | null {
  const by = all.flatMap(({ name, got }) => (got.kind === "vitals" ? [{ name, free: 100 - got.busy, whole: cpu(got.v) != null && memory(got.v) != null }] : []))
    .sort((a, b) => b.free - a.free);
  const [best, next] = by;
  return next && best.whole && best.free > next.free && by.filter((m) => m.whole).length > 1 ? { name: best.name, free: best.free } : null;
}

const short = (n: number) => String(Math.round(n * 10) / 10);
export const amount = (gb: number): string => (gb >= 1000 ? `${short(gb / 1024)} TB` : `${short(gb)} GB`);
/** "14.1 / 18 GB", both in the total's unit. */
export const memText = (v: Vitals): string => `${short(v.mem_total >= 1000 ? v.mem_used / 1024 : v.mem_used)} / ${amount(v.mem_total)}`;
export const tempText = (t: number | null | undefined): string => (t === undefined ? "Not sent" : t === null ? "No sensor" : `${t} °C`);
