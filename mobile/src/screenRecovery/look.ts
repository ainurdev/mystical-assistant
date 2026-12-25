/* The theme for a fallback, as plain values: the fallback may be up because the theme's provider,
   a hook or a face failed, so it reads none of them. */
import type { TextStyle } from "react-native";
import type { Paint } from "../../../shared/themes";

const USED = ["canvas", "panel", "txb", "txm", "line2", "acc", "acc-on"] as const;
export interface RecoveryLook {
  c: Pick<Paint, (typeof USED)[number]>;
  radius: number;
  face?: { text: TextStyle; bold: TextStyle };
}

/** Amroth, the theme the phone starts in (shell/look.ts). Written out, since shared/themes may be what failed. */
export const PLAIN: RecoveryLook = {
  c: { canvas: "#131314", panel: "#282a2c", txb: "#efefef", txm: "#b5babe", line2: "#353638", acc: "#a8c7fa", "acc-on": "#062e6f" },
  radius: 10,
};

const COLOR = /^#[0-9a-f]{6}$/i;

/** What the app wears (`useLook()` fits), or all of PLAIN when any of it is unusable: half of each could be unreadable. */
export function lookOf(from: { theme: { c: Paint; radius: { m: number } }; face?: (weight: "400" | "700") => TextStyle } | null | undefined): RecoveryLook {
  try {
    if (!from) return PLAIN;
    const { c, radius } = from.theme;
    if (!USED.every((k) => COLOR.test(c[k])) || !Number.isFinite(radius.m)) return PLAIN;
    return {
      c: Object.fromEntries(USED.map((k) => [k, c[k]])) as RecoveryLook["c"], radius: radius.m,
      ...(from.face ? { face: { text: from.face("400"), bold: from.face("700") } } : {}),
    };
  } catch { return PLAIN; }
}
