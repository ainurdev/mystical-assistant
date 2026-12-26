/** The words for the weather at a desktop's saved place. Never a position, and never what the desktop wrote about an error. */
import type { Level } from "../node/index.ts";
import type { Weather, WeatherReading } from "./read.ts";
import type { WeatherProblem } from "./weather.ts";

export interface Line { name: string; value: string; sub?: string }
export interface Words { title: string; body: string; steps?: string[] }

const WHERE = "Settings, Appearance, Clock & weather";

/** Stands above the button, before anything is sent. */
export const before = (desktop: string): string =>
  `This is for the place saved on ${desktop}, not for where this phone is. When you press the button, ${desktop} may send that place to Open-Meteo, a weather service on the internet. This phone doesn't contact that service, or say where it is.`;

/** Null: this phone may ask. */
export const closed = (level: Level | null, desktop: string): string | null =>
  level === "admin" ? null : level === null ? `${desktop} hasn't said yet what this phone may do there, so it can't be asked for its weather.`
    : `Weather needs full access to ${desktop}, and this phone has less. It can be changed on ${desktop}, under Settings, Nodes.`;

const NOT = "Not known";
const placeLine = ({ place, builtIn }: Pick<WeatherReading, "place" | "builtIn">, desktop: string): Line => ({
  name: `Place saved on ${desktop}`, value: place ?? "No name that can be shown",
  sub: `${builtIn ? "Mystical starts with this one, so perhaps nobody chose it. " : ""}Change it on ${desktop}, under ${WHERE}`,
});

export function lines(w: Weather, desktop: string): Line[] {
  const deg = (n: number) => `${n} °${w.unit}`;
  return [
    placeLine(w, desktop),
    { name: "Weather", value: w.temp === null && w.sky === null ? NOT : `${w.temp === null ? "Temperature not known" : deg(w.temp)}, ${w.sky?.toLowerCase() ?? "sky not known"}` },
    { name: "High and low that day", value: w.high === null && w.low === null ? NOT : `${w.high === null ? "High not known" : deg(w.high)}, ${w.low === null ? "low not known" : deg(w.low)}` },
    { name: "Wind", value: w.wind ?? NOT },
    { name: "Humidity", value: w.humidity === null ? NOT : `${w.humidity}%` },
    ...(w.sun ? [{ name: "Sunrise and sunset", value: `${w.sun.rise} and ${w.sun.set}`, sub: "On the clock of that place" }] : []),
  ];
}

/** The desktop answered that it has none. */
export const none = (r: Extract<WeatherReading, { kind: "none" }>, desktop: string): Words => ({
  title: `${desktop} has no weather now`,
  body: `It got none from the weather service for ${r.place ?? "its saved place"}. It waits 10 minutes before it tries again, so until then the answer stays the same.`,
});

/** Null: trouble with the connection itself, which the pairing screens have words for. */
export function problemWords(p: WeatherProblem, desktop: string): Words | null {
  switch (p.kind) {
    case "access": return { title: `${desktop} doesn't let this phone see its weather`, body: `That needs full access. It can be changed on ${desktop}, under Settings, Nodes.` };
    case "not_found": return { title: `${desktop} doesn't tell its weather`, body: "Mystical there may be older than this, or newer than this app." };
    case "desktop": return { title: `${desktop} answered with an error`, body: "So its weather isn't known. Mystical there may still be starting. Check again in a minute." };
    case "unreadable": return { title: `${desktop} answered without weather this app can use`, body: "The weather service may have left it out, or Mystical may need an update there or here." };
    default: return null;
  }
}

/** Beside every reading, a new one too. */
export const undated = (desktop: string): string =>
  `${desktop} doesn't say how old its weather is. It keeps an answer for 10 minutes, and when the weather service then fails, it sends that old one again.`;

/** As long as the desktop itself keeps an answer. */
export const OLD_MS = 600_000;
/** In the future only when this phone's clock was set back. Then its age isn't known, and it counts as old. */
export const isOld = (at: number, now: number): boolean => now - at >= OLD_MS || at - now > 2_000;
export function age(at: number, now: number, desktop: string): string {
  const min = Math.floor((now - at) / 60_000);
  if (at - now > 2_000) return `${desktop} was asked before this phone's clock was changed. The weather may be different now.`;
  if (min < 1) return `${desktop} was asked just now.`;
  const when = min < 60 ? `${min} min` : min < 2880 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} days`;
  return `${desktop} was asked ${when} ago.${isOld(at, now) ? " The weather may be different now." : ""}`;
}
/** For a screen reader, once, when a reading came. */
export const spoken = (w: Weather, desktop: string): string => `${lines(w, desktop).map((l) => `${l.name}: ${l.value}`).join(". ")}. ${undated(desktop)}`;
