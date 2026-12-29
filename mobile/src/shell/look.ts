/** Which desktop theme the phone wears. The themes are the desktop's own (shared/themes). */
import { THEMES, themeOf, type Theme } from "../../../shared/themes";

export interface LookPrefs {
  theme: string;
  /** Wear the theme's day or night twin, as the phone's own setting says. */
  follow: boolean;
}

/** The theme the approved phone layout was drawn in. */
const DEFAULT: LookPrefs = { theme: "amroth", follow: true };

export function toLook(v: unknown): LookPrefs {
  const p = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof LookPrefs, unknown>>;
  return {
    theme: THEMES.some((t) => t.key === p.theme) ? (p.theme as string) : DEFAULT.theme,
    follow: typeof p.follow === "boolean" ? p.follow : DEFAULT.follow,
  };
}

/** The theme to draw. One without a twin, like AURORA, stays as it is by day too. */
export function worn(p: LookPrefs, light: boolean): Theme {
  const t = themeOf(p.theme);
  return p.follow && t.light !== light && t.twin ? themeOf(t.twin) : t;
}
