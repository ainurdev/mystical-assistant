/* The few icons a chat needs that the sidebar's set doesn't have, from lucide 1.21 (ISC licence). */
import Svg, { Path, Rect } from "react-native-svg";

/** The least a finger should have to hit, as in the sidebar's parts. */
export const TAP = 48;

const PATHS = {
  "arrow-up": ["m5 12 7-7 7 7", "M12 19V5"],
  "arrow-down": ["M12 5v14", "m19 12-7 7-7-7"],
  wrench: ["M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z"],
  lock: ["M7 11V7a5 5 0 0 1 10 0v4"],
  square: [],
} as const;

export function Glyph({ name, size = 20, color }: { name: keyof typeof PATHS; size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {name === "square" && <Rect x="3" y="3" width="18" height="18" rx="2" />}
      {name === "lock" && <Rect x="3" y="11" width="18" height="11" rx="2" />}
      {PATHS[name].map((d) => <Path key={d} d={d} />)}
    </Svg>
  );
}
