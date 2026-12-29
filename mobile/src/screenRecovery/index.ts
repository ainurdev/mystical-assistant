/* A screen that fails to draw is replaced by a way on, and nothing else is.
   How it is mounted: contract/screenRecovery/README.md and wiring.patch. */
export { AppRecovery, type AppRecoveryProps } from "./AppRecovery";
export { type Shape, type Way } from "./Fallback";
export { guarded } from "./guarded";
export { lookOf, PLAIN, type RecoveryLook } from "./look";
export { ScreenRecovery, type ScreenRecoveryProps } from "./ScreenRecovery";
