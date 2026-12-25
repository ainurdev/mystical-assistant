/* The gallery's own icons, from lucide 1.21 (ISC licence) as the sidebar's; these it doesn't have. */
import Svg, { Circle, Path, Rect } from "react-native-svg";

const PATHS = {
  image: ["m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"],
  "image-off": ["M2 2 22 22", "M10.41 10.41a2 2 0 1 1-2.83-2.83", "M13.5 13.5 6 21", "M18 12l3 3", "M3.59 3.59A1.99 1.99 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.052-.22 1.41-.59", "M21 15V5a2 2 0 0 0-2-2H9"],
  play: ["M6 5v14l12-7z"],
  minus: ["M5 12h14"],
} as const;
export type GlyphName = keyof typeof PATHS;

export function Glyph({ name, size = 22, color }: { name: GlyphName; size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {name === "image" && <><Rect x="3" y="3" width="18" height="18" rx="2" /><Circle cx="9" cy="9" r="2" /></>}
      {PATHS[name].map((d) => <Path key={d} d={d} />)}
    </Svg>
  );
}
