/* Pairing and each desktop's connection, for the sidebar shell's `pairing`, `machine` and
   `settings` slots. README.md says how to wire them. */
export { createPairing, type Pairing, type PairingParts, type VaultState } from "./pairing";
export { PairDesktop, type PairDesktopProps } from "./PairDesktop";
export { DesktopConnection, type DesktopConnectionProps } from "./DesktopConnection";
export { PairedDesktops } from "./PairedDesktops";
export { InScroller, type Shield } from "./bits";
