/* Colour sums the dashboard leaves to CSS (`color-mix(in oklab, …)`), for clients without it.
   Pure, no dependencies. Every colour in and out is "#rrggbb", or "#rrggbbaa" from `fade`. */

type Triple = [number, number, number];

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const two = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 255).toString(16).padStart(2, "0");

const channels = (hex: string): Triple => [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255)) as Triple;

function toOklab(hex: string): Triple {
  const [r, g, b] = channels(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, a, b]: Triple): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return "#" + [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => two(gam(Math.max(0, c)))).join("");
}

/** `color-mix(in oklab, over part, under)`: `part` (0-1) of `over`, the rest `under`. */
export function mix(over: string, part: number, under: string): string {
  const x = toOklab(over), y = toOklab(under);
  return fromOklab(x.map((v, i) => v * part + y[i] * (1 - part)) as Triple);
}

/** `color-mix(in srgb, c part, transparent)`. */
export const fade = (c: string, part: number): string => c + two(part);

/** WCAG contrast between two opaque colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const y = (hex: string) => { const [r, g, bl] = channels(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const [hi, lo] = [y(a), y(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}
