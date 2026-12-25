/* The rows' icons, from lucide 1.21 (ISC licence), in the way of ../sessions/glyph.tsx: only what the sidebar's set hasn't got. */
import Svg, { Circle, Path, Rect } from "react-native-svg";

const PATHS = {
  plan: ["M13 5h8", "M13 12h8", "M13 19h8", "m3 17 2 2 4-4", "m3 7 2 2 4-4"],
  good: ["m9 12 2 2 4-4"],
  bad: ["m15 9-6 6", "m9 9 6 6"],
  what: ["M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3", "M12 17h.01"],
  report: ["M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z", "M14 2v5a1 1 0 0 0 1 1h5", "M10 9H8", "M16 13H8", "M16 17H8"],
  rule: ["M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z", "M12 8v4", "M12 16h.01"],
  key: ["M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"],
  message: ["M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"],
  agent: ["M12 8V4H8", "M2 14h2", "M20 14h2", "M15 13v2", "M9 13v2"],
  merge: ["M6 21V9a9 9 0 0 0 9 9"],
  web: ["M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20", "M2 12h20"],
} as const;
export type GlyphName = keyof typeof PATHS;
const ROUND: readonly GlyphName[] = ["good", "bad", "what", "web"];

export function Glyph({ name, size = 18, color }: { name: GlyphName; size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {ROUND.includes(name) && <Circle cx="12" cy="12" r="10" />}
      {name === "agent" && <Rect x="4" y="8" width="16" height="12" rx="2" />}
      {name === "merge" && <><Circle cx="18" cy="18" r="3" /><Circle cx="6" cy="6" r="3" /></>}
      {PATHS[name].map((d) => <Path key={d} d={d} />)}
    </Svg>
  );
}
