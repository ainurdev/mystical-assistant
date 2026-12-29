/**
 * The desktop's wall clock, which is the only one its automations know.
 *
 * No route names its time zone, so the offset is measured: automations/preview says at which
 * moment a wall-clock time falls there. The zone's name stays unknown, and is never guessed.
 * An offset holds for a day, not for good: a time further on is measured on its own day.
 * The phone's clock and zone decide nothing. They are only named beside the desktop's.
 *
 * What the desktop does when its clocks change (automations.py): "once" keeps its wall time. A
 * timer counts minutes that pass. "Times a day" are minutes after midnight, so on the day itself
 * the runs are an hour off. The previews come from the same code, so they show that.
 */
import type { Trigger } from "./wire.ts";

export interface Zone {
  /** Minutes ahead of UTC. */
  offset: number;
  /** The clocks change there within about a week, so a time shown here can be off by the change. */
  shifting: boolean;
}
export interface Wall { y: number; m: number; d: number; hh: number; mm: number; /** 0 is Monday. */ day: number }

const pad = (n: number): string => String(n).padStart(2, "0");
export function wall(at: number, z: Zone): Wall {
  const t = new Date((at + z.offset * 60) * 1000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), hh: t.getUTCHours(), mm: t.getUTCMinutes(), day: (t.getUTCDay() + 6) % 7 };
}
export const hhmm = (w: Pick<Wall, "hh" | "mm">): string => `${pad(w.hh)}:${pad(w.mm)}`;
export const stamp = (w: Wall): string => `${w.y}-${pad(w.m)}-${pad(w.d)}T${hhmm(w)}`;
/** The moment of "2026-12-31T09:00" there, or null for no such time. */
export function epochOf(at: string, z: Zone): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(at);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const t = new Date(Date.UTC(y, mo - 1, d, h, mi));
  return t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? t.getTime() / 1000 - z.offset * 60 : null;
}
/** Noon of the day a moment falls on there. */
export const noonOf = (at: number, z: Zone): string => `${stamp(wall(at, z)).slice(0, 10)}T12:00`;
/** "UTC+1", "UTC+3:30". */
export function zoneName(offset: number): string {
  const a = Math.abs(offset), h = Math.floor(a / 60), m = a % 60;
  return `UTC${offset < 0 ? "-" : "+"}${h}${m ? `:${pad(m)}` : ""}`;
}

/** Asks `next(trigger)` for the first moment a trigger falls on, three times. Null when it can't say. */
export async function measure(now: number, next: (t: Trigger) => Promise<number | null>): Promise<Zone | null> {
  const noon = async (days: number): Promise<number | null> => {
    const w = wall(now + days * 86400, { offset: 0, shifting: false }), at = `${stamp(w).slice(0, 10)}T12:00`;
    const got = await next({ kind: "once", at });
    return got === null ? null : Math.round((epochOf(at, { offset: 0, shifting: false })! - got) / 60);
  };
  const soon = await noon(2), later = await noon(9);
  if (soon === null || later === null || Math.abs(soon) > 15 * 60) return null;
  // Today's own: a time an hour from now, by the clock of the day after tomorrow, falls there when both agree.
  const t = Math.floor((now + 3600) / 60) * 60, at = hhmm(wall(t, { offset: soon, shifting: false }));
  const got = await next({ kind: "daily", count: 1, start: at, end: at });
  if (got === null) return null;
  const off = Math.round((got - t) / 60), change = off > 12 * 60 ? off - 24 * 60 : off;
  return { offset: soon - change, shifting: change !== 0 || soon !== later };
}

const mins = (s: string): number => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
/** A day's times, in minutes, as automations.py slots() spaces them. */
export function slots(t: Extract<Trigger, { kind: "daily" }>): number[] {
  const a = mins(t.start), b = mins(t.end);
  return t.count === 1 ? [a] : Array.from({ length: t.count }, (_, i) => Math.round(a + ((b - a) * i) / (t.count - 1)));
}
/** automations.py CATCH_UP_S: how late a missed time still runs. */
export const CATCH_UP_S = 12 * 3600;
/**
 * Whether an enabled automation that gets this trigger now starts within seconds. The desktop
 * keeps the time of the last run on a save, so a time earlier today counts as missed and is made
 * up at once (AUTO-F10), and so does a shorter timer. "unknown" without its clock.
 */
export function startsAtOnce(t: Trigger, last: { fire?: number; check?: number }, now: number, z: Zone | null): boolean | "unknown" {
  if (t.kind === "timer") return last.check === undefined ? "unknown" : now - last.check >= t.every * 60;
  if (t.kind !== "daily") return false;
  if (last.fire === undefined || !z) return "unknown";
  const w = wall(now, z), midnight = now - ((now + z.offset * 60) % 86400);
  return [[midnight, w.day], [midnight - 86400, (w.day + 6) % 7]].some(([day, wd]) =>
    (!t.days?.length || t.days.includes(wd!)) && slots(t).some((m) => { const at = day! + m * 60; return at > last.fire! && at <= now && now - at <= CATCH_UP_S; }));
}
