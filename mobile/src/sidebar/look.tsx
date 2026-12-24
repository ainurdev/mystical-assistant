/* The look every part of the sidebar shares: the desktop's theme, its faces, and what the phone
   itself asks for (text size, reduced motion). */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { AccessibilityInfo, Platform, useWindowDimensions, type TextStyle } from "react-native";
import type { Paint, Theme } from "../../../shared/themes";

export type Weight = "400" | "500" | "600" | "700";
/** A loaded face's name per weight, as expo-font registered them. On Android a face loaded from a
 *  file has one weight, so each needs its own name. */
export type Faces = Record<Weight, string>;
/** Faces the app has loaded, by the family name a theme gives (`theme.font`, `theme.mono`), and
 *  the wordmark's. One that isn't here is drawn in the system's own. */
export interface Fonts { families?: Record<string, Faces>; wordmark?: string }

export interface Look {
  theme: Theme; c: Paint;
  face: (weight: Weight, mono?: boolean) => TextStyle;
  wordmark: TextStyle;
  /** The phone's text size, 1 = normal. */
  scale: number;
  width: number; height: number;
  still: boolean;                   // reduced motion
}

const Ctx = createContext<Look | null>(null);

export function useLook(): Look {
  const l = useContext(Ctx);
  if (!l) throw new Error("The sidebar's parts need a <LookProvider>");
  return l;
}

function useStill(): boolean {
  const [still, setStill] = useState(false);
  useEffect(() => {
    let on = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((v) => { if (on) setStill(v); });
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setStill);
    return () => { on = false; sub.remove(); };
  }, []);
  return still;
}

const SYSTEM_MONO = Platform.select({ ios: "Menlo", default: "monospace" });
const SYSTEM_SERIF = Platform.select({ ios: "Georgia", default: "serif" });

export function LookProvider({ theme, fonts, children }: { theme: Theme; fonts?: Fonts; children: ReactNode }) {
  const { fontScale, width, height } = useWindowDimensions();
  const still = useStill();
  const look = useMemo<Look>(() => ({
    theme, c: theme.c, scale: fontScale, width, height, still,
    face: (weight, mono) => {
      const own = fonts?.families?.[mono ? theme.mono : theme.font];
      if (own) return { fontFamily: own[weight] };
      return mono ? { fontFamily: SYSTEM_MONO, fontWeight: weight } : { fontWeight: weight };
    },
    wordmark: fonts?.wordmark ? { fontFamily: fonts.wordmark } : { fontFamily: SYSTEM_SERIF, fontWeight: "600" },
  }), [theme, fonts, fontScale, width, height, still]);
  return <Ctx.Provider value={look}>{children}</Ctx.Provider>;
}
