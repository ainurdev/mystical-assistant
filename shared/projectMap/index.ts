/** A project's code map on a paired desktop. No dependency, no platform API, no mock. */
export * from "./places.ts";
export * from "./read.ts";
export { createMapClient, PAGE_MAX, sameMap, type Look, type MapClient, type MapProblem, type MapResult, type OffWhy, type Pick } from "./client.ts";
export * from "./view.ts";
export * from "./words.ts";
export { MAP_ROUTES, type MapStateWire, type MapToolWire } from "./wire.ts";
