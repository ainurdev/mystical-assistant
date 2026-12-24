/**
 * Colours under the desktop's own token names (bridge/dashboard/web/src/lib/theme.ts), so
 * a screen written against them keeps working when the generated palettes arrive.
 *
 * shortcut: one hand-copied pair, FLINT night and day, chosen by the system setting. All
 * desktop themes and the picker come with shared/themes.gen.json; swap `night`/`day` then
 * and delete the copies.
 */
import { useColorScheme } from "react-native";

const night = {
  dark: true,
  canvas: "#0c0c0e", panel: "#18181b", panel2: "#131315",
  txb: "#fafafa", tx: "#d4d4d8", txd: "#9a9aa3", line: "#55555c",
  acc: "#ff8a3d", accOn: "#160b05", ask: "#ff4fa3",
  ok: "#30d158", warn: "#f5c542", err: "#ff5d5d", info: "#64b5ff",
};
export type Theme = typeof night;

const day: Theme = {
  dark: false,
  canvas: "#ebebed", panel: "#ffffff", panel2: "#f7f7f8",
  txb: "#18181c", tx: "#3a3b3e", txd: "#56565a", line: "#7c7d81",
  acc: "#aa4604", accOn: "#ffffff", ask: "#c01573",
  ok: "#057032", warn: "#775e01", err: "#bc2122", info: "#096790",
};

export function useTheme(): Theme {
  return useColorScheme() === "light" ? day : night;
}
