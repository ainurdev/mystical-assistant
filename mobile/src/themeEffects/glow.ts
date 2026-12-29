/* TEXT GLOW, for the app's own titles. Apart from the rest, so the sidebar can import it without a circle. */
import { createContext, useContext } from "react";
import type { TextStyle } from "react-native";

export const GlowCtx = createContext<TextStyle | undefined>(undefined);
/** The style a title adds, or nothing. */
export const useGlow = (): TextStyle | undefined => useContext(GlowCtx);
