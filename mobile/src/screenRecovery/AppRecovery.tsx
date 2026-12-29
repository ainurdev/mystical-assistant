/* The last boundary, round the whole app: for a fault in the shell, the theme or anything else that
   no screen's own boundary stands round. Above it is nothing, so it leans on nothing. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import type { RecoveryLook } from "./look";
import type { Way } from "./Fallback";
import { ScreenRecovery } from "./ScreenRecovery";

export interface AppRecoveryProps {
  draw: () => ReactNode;
  /** What the app wore last. It is checked, and Amroth stands in for one that can't be used. */
  look?: () => RecoveryLook;
  /** True on the sidebar itself: there is nowhere to go back to, so Back leaves the app as always. */
  atHome: () => boolean;
  /** Forget where you were. The app is then drawn from its first screen. */
  onHome: () => void;
  /** Wear the standard theme until another is picked, leaving the stored choice alone. */
  onPlainLook?: () => void;
  /** The app left the screen, or came back, while it isn't drawn: its own listeners are gone with it. */
  onAppState?: (now: "background" | "active") => void;
}

/** Drawn only while the app isn't. */
function Watch({ onAppState }: Pick<AppRecoveryProps, "onAppState">) {
  const told = useRef(onAppState);
  useEffect(() => { told.current = onAppState; });
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { if (s === "background" || s === "active") told.current?.(s); });
    return () => sub.remove();
  }, []);
  return null;
}

const APP = ["app"];

export function AppRecovery({ draw, look, atHome, onHome, onPlainLook, onAppState }: AppRecoveryProps) {
  const [down, setDown] = useState(false), [, moved] = useState(0);
  const home: Way | undefined = down && !atHome() ? { label: "Go to the sidebar", onPress: () => { onHome(); moved((n) => n + 1); }, retry: true } : undefined;
  return (
    <>
      <ScreenRecovery kind="app" at={APP} shape="cover" draw={draw} look={down ? look?.() : undefined} onDown={setDown} back={home}
        ways={onPlainLook ? [{ label: "Try the standard look", onPress: onPlainLook, retry: true }] : []} />
      {down && <Watch onAppState={onAppState} />}
    </>
  );
}
