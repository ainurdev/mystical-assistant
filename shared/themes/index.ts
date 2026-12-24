/* The desktop's themes for the phone app (and any other client without CSS).

   themes.gen.ts is a copy of what the dashboard's lib/theme.ts builds; generate.mjs writes it
   and `--check` fails when it is stale. Nothing here invents a colour: `paint` adds only the
   mixes the approved phone layout (D · Sidebar) makes from a theme's own tokens, the way the
   dashboard's index.css does with color-mix.

   Corners come from the theme's own `prad`, so AURORA stays square and PEBBLE stays round. */
import { fade, mix } from "./color";
import { THEME_DATA } from "./themes.gen";

export { contrast, fade, mix } from "./color";

/** The tokens every desktop palette has. Same names as the dashboard's CSS variables. */
export type Token =
  | "acc" | "acc-on" | "ask" | "ok" | "warn" | "err" | "err-hi" | "err-b" | "err-g"
  | "info" | "info-hi" | "info-b" | "purple" | "purple-d" | "purple-h" | "purple-b" | "purple-g"
  | "tool" | "think" | "butler"
  | "txb" | "txh" | "tx" | "txm" | "txd" | "txf" | "txl" | "txg"
  | "canvas" | "panel" | "panel2" | "panel3";
/** Tokens only some themes carry: MIDDLE-EARTH's frame and crest, SUNSET's second accent. */
export type ExtraToken = "acc2" | "side" | "side-row" | "side-well" | "crest";

export type ThemeFamily = "aurora" | "claude" | "flint" | "pebble" | "middle-earth";

export interface ThemeData {
  key: string;
  family: ThemeFamily;
  name: string;
  feel: string;
  light: boolean;
  /** The same colouring on the other ground, or null when there is none. */
  twin: string | null;
  /** The interface face's family name; "" means the system's own. */
  font: string;
  mono: string;
  /** The corner of panels and inputs, in px. */
  corner: number;
  pal: Record<Token, string> & Partial<Record<ExtraToken, string>>;
}

/** A theme's tokens plus the surfaces the phone layout mixes from them. */
export type Paint = Record<Token, string> & {
  line: string; line2: string;   // hairline, and the stronger one round controls
  sel: string;                   // the open row, the pressed tab: blue text on it is info-hi, `info` drops under 4.5:1
  well: string;                  // search and tab wells
  accLine: string; accWash: string;   // the picked machine's outline and wash
  crest: string;                 // the emblem's heart
  scrim: string;
};

export interface Theme extends Omit<ThemeData, "pal"> {
  c: Paint;
  radius: { s: number; m: number; l: number };
}

export const THEMES: readonly ThemeData[] = THEME_DATA;
/** What the dashboard falls back to for a key it doesn't know (theme.ts toTheme). */
export const FALLBACK_THEME = "aqua";

function paint(pal: ThemeData["pal"]): Paint {
  return {
    ...pal,
    line: mix(pal.txl, 0.2, pal.canvas), line2: mix(pal.txl, 0.34, pal.canvas),
    sel: mix(pal.acc, 0.15, pal.canvas), well: mix(pal.txb, 0.05, pal.canvas),
    accLine: fade(pal.acc, 0.42), accWash: fade(pal.acc, 0.09),
    crest: pal.crest ?? pal.purple, scrim: fade("#000000", 0.55),
  };
}

const made = new Map<string, Theme>();

/** The theme a desktop's key names; one this build doesn't know yet reads as the fallback. */
export function themeOf(key: string | null | undefined): Theme {
  const data = THEMES.find((t) => t.key === key) ?? THEMES.find((t) => t.key === FALLBACK_THEME)!;
  let t = made.get(data.key);
  if (!t) {
    const { pal, ...rest } = data, m = data.corner;
    t = { ...rest, c: paint(pal), radius: { s: Math.max(0, m - 2), m, l: m && m + 4 } };
    made.set(data.key, t);
  }
  return t;
}
