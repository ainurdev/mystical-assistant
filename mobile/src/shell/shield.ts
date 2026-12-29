/** Keeps the screen out of screenshots, recordings and the app switcher while something private is
 *  typed. Each caller has its own key, so one that ends doesn't uncover another. */
import * as ScreenCapture from "expo-screen-capture";
import { Platform } from "react-native";
import type { Shield } from "../pairing";

let count = 0, blurred = 0;
export const shield: Shield = (ready) => {
  const key = `private-${++count}`, ios = Platform.OS === "ios";
  void ScreenCapture.preventScreenCaptureAsync(key).then(() => ready?.(true), () => ready?.(false));
  if (ios && blurred++ === 0) void ScreenCapture.enableAppSwitcherProtectionAsync(1).catch(() => {});
  return () => {
    void ScreenCapture.allowScreenCaptureAsync(key).catch(() => {});
    if (ios && --blurred === 0) void ScreenCapture.disableAppSwitcherProtectionAsync().catch(() => {});
  };
};
