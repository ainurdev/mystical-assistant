/** Everything the app imports to talk to a desktop. No dependency, no platform API. */
export * from "./link.ts";
export * from "./address.ts";
export * from "./wire.ts";
export * from "./rights.ts";
export * from "./received.ts";
export { continuedBy, continuedName, mayBePrompt } from "./copies.ts";
export { echoes, heldTitle, plainTitle, shownBranch } from "./titles.ts";
export * from "./client.ts";
export * from "./attach.ts";
export * from "./controls.ts";
export { FLOW_TRIMS, refuseFlow, type FlowRun, type FlowStart } from "./flow.ts";
export { helperCard, startsHelpers, type HelperBar, type HelperCard, type HelperGap, type HelperStart, type HelperTarget, type HelperTask } from "./helpers.ts";
export { onPlace, placeName, placeNote, placeOfTurn, UNKNOWN_PLACE, type Place, type Ran } from "./place.ts";
export * from "./recover.ts";
export type { Condition, Destination, OnlyIf, OnlyIfDesign, SendTarget, SendWhere, UnsentWhy } from "./target.ts";
export { PROTOCOL, type Feature } from "./proposed.ts";
