/**
 * What a desktop says of the weather at its saved place, read field by field.
 *
 * From bridge/weather.py `current` at 89bc66d1, over GET weather. Three things it doesn't say:
 *  - How old it is. It keeps an answer for 10 minutes, and when the service fails after that it hands out the
 *    last one it had, as `available: true` like a new one. words.ts says so beside every reading.
 *  - What was left out. Without the service's `current` part it sends 0°, CLEAR, 0 wind and 0% humidity. All
 *    four together, or that humidity alone, are read as not known. A single 0° can be a real one and is kept.
 *  - Whether anybody chose the place. Its built-in one is told by its name (`builtIn`).
 *
 * Its time zone goes no further than this file.
 */
export type Unit = "C" | "F";
export interface Weather {
  kind: "weather";
  /** Null: no name that can be shown. */
  place: string | null;
  /** The place is the one Mystical comes with. */
  builtIn: boolean;
  /** Null: an unknown unit, and then no temperature is kept either. */
  unit: Unit | null;
  temp: number | null;
  sky: string | null;
  high: number | null;
  low: number | null;
  wind: string | null;
  humidity: number | null;
  /** On the place's own clock, "07:12". Null also from an older desktop. */
  sun: { rise: string; set: string } | null;
}
/** `none`: the desktop has no weather to give. */
export type WeatherReading = Weather | { kind: "none"; place: string | null; builtIn: boolean };

export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

const BUILT_IN = "SAN FRANCISCO";
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/g;
/** A name set by hand on the desktop may be anything, a position too. That isn't shown. */
const POSITION = /\d[.,]\d{2}|\d\s*[°º′'"]/;
function placeOf(x: unknown): string | null {
  if (typeof x !== "string") return null;
  const s = x.slice(0, 480).replace(UNSEEN, " ").replace(/\s+/g, " ").trim();
  if (!/[^\s\d.,;:+—-]/.test(s) || POSITION.test(s)) return null;
  // As the desktop's `placeName`: an old name in capitals gets small letters, but for a country's two.
  const parts = s.split(",").map((p) => p.trim()).filter(Boolean);
  const nice = parts.map((p, i) => ((i > 0 && i === parts.length - 1 && p.length === 2) || p !== p.toUpperCase() ? p : p.toLowerCase().replace(/(^|[\s-])\S/g, (c) => c.toUpperCase()))).join(", ");
  const all = [...nice];
  return all.length > 80 ? `${all.slice(0, 79).join("")}…` : nice;
}
const within = (x: unknown, from: number, to: number): number | null => (typeof x === "number" && x >= from && x <= to ? Math.round(x) + 0 : null);
const skyOf = (x: unknown): string | null => (typeof x === "string" && /^[A-Z][A-Z ]{1,29}$/.test(x) ? x.charAt(0) + x.slice(1).toLowerCase() : null);
const windOf = (x: unknown): string | null => (typeof x === "string" && /^\d{1,3} (km\/h|mph)$/.test(x) ? x : null);
const time = (x: unknown): string | null => (typeof x === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(x) ? x : null);

/** Null: not an answer this app knows, or no weather in it. Then nothing of it is shown. */
export function readWeather(b: unknown): WeatherReading | null {
  if (!isObject(b) || typeof b.available !== "boolean") return null;
  const place = placeOf(b.loc), builtIn = b.loc === BUILT_IN;
  if (!b.available) return { kind: "none", place, builtIn };
  const unit = b.unit === "C" || b.unit === "F" ? b.unit : null;
  const degrees = (x: unknown) => (unit === "C" ? within(x, -100, 70) : unit === "F" ? within(x, -148, 158) : null);
  const percent = typeof b.hum === "string" && /^\d{1,3}%$/.test(b.hum) ? within(parseInt(b.hum, 10), 1, 100) : null;
  const wind = windOf(b.wind), left = b.temp === 0 && b.cond === "CLEAR" && b.hum === "0%" && !!wind?.startsWith("0 ");
  const high = degrees(b.hi), low = degrees(b.lo), turned = high !== null && low !== null && high < low;
  const rise = time(b.sunrise), set = time(b.sunset);
  const w: Weather = {
    kind: "weather", place, builtIn, unit,
    temp: left ? null : degrees(b.temp), sky: left ? null : skyOf(b.cond),
    high: turned ? null : high, low: turned ? null : low,
    wind: left ? null : wind, humidity: percent, sun: rise && set ? { rise, set } : null,
  };
  return [w.temp, w.sky, w.high, w.low, w.wind, w.humidity].every((x) => x === null) ? null : w;
}
