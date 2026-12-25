/** A turn's events as rows a phone can show. No dependency, no platform API, no network, nothing stored. */
export { frameOf, keyAt, readEvents, stepExtra, type Read } from "./read.ts";
export { RUN_PROJECT, RUN_TOOL, withoutRunCommands } from "./runs.ts";
export { isSlot, opens, SHOWN, textOf, type EventKind, type EventRow, type Item, type Outcome, type Part, type SlotKind } from "./rows.ts";
