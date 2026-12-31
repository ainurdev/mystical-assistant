/** The words for a desktop's load. Nothing here says that a desktop is idle: no answer of today shows that for sure (read.ts). */
import type { LoadProblem } from "./load.ts";
import type { Measured } from "./read.ts";

export interface Line { name: string; value: string; sub?: string }
export interface Words { title: string; body: string; steps?: string[] }

/** The desktop's own mark for busy (bridge/sysinfo.py `state`). */
const HIGH = 85;
/** Where the dashboard's machine row turns the disk red and the temperature yellow (web lib/nodevitals). */
const FULL = 95, HOT = 80;

export function lines({ cpu, memory, disk, temperature: t }: Measured, desktop: string): Line[] {
  const unknown = { value: "Not known", sub: `${desktop} sent no usable number` };
  return [
    { name: "Processor", ...(cpu === null ? { value: "Not known", sub: `${desktop} sent no usable number` }
      : cpu === 0 ? { value: "0%, or not measured", sub: `${desktop} sends 0 for both. Checking again may tell` }
        : { value: `${cpu}% in use${cpu > HIGH ? ", high" : ""}`, sub: `All cores together. An average, and ${desktop} doesn't say over how long` }) },
    { name: "Memory", ...(memory === null ? { value: "Not known", sub: `${desktop} sent no usable number` }
      : { value: `${memory.percent}% in use`, sub: `Of ${memory.total} GB` }) },
    ...(disk === undefined ? [] : [{ name: "Disk", ...(disk === null ? unknown
      : { value: `${disk.percent}% in use${disk.percent >= FULL ? ", almost full" : ""}`, sub: `${disk.free} of ${disk.total} GB free` }) }]),
    ...(t === undefined ? [] : [{ name: "Temperature", ...(t === null ? unknown
      : t === "none" ? { value: "No sensor", sub: `${desktop} has none that Mystical can read` }
        : { value: `${t} °C${t >= HOT ? ", high" : ""}`, sub: "Its processor's hottest sensor" }) }]),
  ];
}

export const unsupported = (desktop: string): Words => ({
  title: `${desktop} can't measure its load`,
  body: "Mystical there may be older than this, and without psutil, the part that measured it then. That says nothing about how busy the desktop is.",
  steps: [`On ${desktop}, update Mystical, or install psutil for the Python that runs it.`, "Restart Mystical there, then check again."],
});

/** Null: trouble with the connection itself, which the pairing screens have words for. */
export function problemWords(p: LoadProblem, desktop: string): Words | null {
  switch (p.kind) {
    case "access": return { title: `${desktop} doesn't let this phone see its load`, body: "Its Mystical may be older than this, or this phone's access was changed there." };
    case "not_found": return { title: `${desktop} doesn't tell its load`, body: "Mystical there may be older than this, or newer than this app." };
    case "desktop": return { title: `${desktop} answered with an error`, body: "So its load isn't known. Mystical there may still be starting. Check again in a minute." };
    case "unreadable": return { title: `${desktop} answered, but this app can't read it`, body: "So its load isn't known. Mystical may need an update there or here." };
    default: return null;
  }
}

/** After this a reading is called old. Load changes from one second to the next. */
export const OLD_MS = 30_000;
/** In the future only when this phone's clock was set back. Then its age isn't known, and it counts as old. */
export const isOld = (at: number, now: number): boolean => now - at >= OLD_MS || at - now > 2_000;
export function age(at: number, now: number): string {
  const s = Math.floor((now - at) / 1000), min = Math.floor(s / 60);
  if (at - now > 2_000) return "Read before this phone's clock was changed. It may be different now.";
  if (!isOld(at, now)) return s < 10 ? "Read just now." : "Read less than 30 seconds ago.";
  const when = min < 1 ? "less than a minute" : min < 60 ? `${min} min` : min < 2880 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} days`;
  return `Read ${when} ago. It may be different now.`;
}
/** For a screen reader, once, when a reading came. */
export const spoken = (m: Measured, desktop: string): string =>
  `${desktop}. ${lines(m, desktop).map((l) => `${l.name}: ${l.value}`).join(". ")}.`;
